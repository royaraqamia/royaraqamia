package com.royaraqamia.app.viewer

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import androidx.annotation.StringRes
import com.royaraqamia.app.R
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.zip.ZipFile

enum class ApkFailure {
    OVERSIZED,
    UNREADABLE,
    NOT_APK,
    UNSIGNED,
    SPLIT_INCOMPLETE,
    SPLIT_MISMATCH,
}

enum class ApkComponentKind {
    ACTIVITY,
    SERVICE,
    RECEIVER,
    PROVIDER,
}

data class ApkComponent(
    val kind: ApkComponentKind,
    val name: String,
    val exported: Boolean,
)

data class ApkComponentCounts(
    val activities: Int = 0,
    val services: Int = 0,
    val receivers: Int = 0,
    val providers: Int = 0,
) {
    val total: Int
        get() = activities + services + receivers + providers
}

data class ApkSigner(
    val sha256: String,
    val sha1: String,
)

data class ApkArtifact(
    val uri: String,
    val displayName: String,
    val archiveBytes: Long,
    val unpackedBytes: Long?,
    val sha256: String,
    val packageName: String,
    val versionName: String?,
    val versionCode: Long,
    val minSdk: Int,
    val targetSdk: Int,
    val label: String?,
    val icon: Bitmap?,
    val permissions: List<String>,
    val components: List<ApkComponent>,
    val componentCounts: ApkComponentCounts,
    val componentsTruncated: Boolean,
    val signers: List<ApkSigner>,
    val splitName: String?,
    val debuggable: Boolean,
)

sealed interface ApkEntry {
    data class Ready(val artifact: ApkArtifact) : ApkEntry

    data class Failed(val failure: ApkFailure) : ApkEntry
}

data class ApkSplitSet(
    val uris: List<String>,
    val artifacts: List<ApkArtifact>,
) {
    val base: ApkArtifact
        get() = artifacts.first()

    val totalArchiveBytes: Long
        get() = artifacts.fold(0L) { total, artifact -> total + artifact.archiveBytes }

    val totalUnpackedBytes: Long?
        get() = if (artifacts.all { it.unpackedBytes != null }) {
            artifacts.fold(0L) { total, artifact -> total + (artifact.unpackedBytes ?: 0L) }
        } else {
            null
        }

    val permissions: List<String>
        get() = artifacts.flatMap { it.permissions }.distinct().sorted()

    val signers: List<ApkSigner>
        get() = base.signers

    val componentCounts: ApkComponentCounts
        get() = artifacts.fold(ApkComponentCounts()) { total, artifact ->
            ApkComponentCounts(
                activities = total.activities + artifact.componentCounts.activities,
                services = total.services + artifact.componentCounts.services,
                receivers = total.receivers + artifact.componentCounts.receivers,
                providers = total.providers + artifact.componentCounts.providers,
            )
        }

    val components: List<ApkComponent>
        get() = artifacts
            .flatMap { it.components }
            .distinctBy { it.kind to it.name }
            .take(ViewerApk.MAX_COMPONENT_ITEMS)

    val componentsTruncated: Boolean
        get() =
            artifacts.any { it.componentsTruncated } ||
                artifacts.flatMap { it.components }.distinctBy { it.kind to it.name }.size >
                ViewerApk.MAX_COMPONENT_ITEMS
}

data class ApkPreparation(
    val entries: Map<String, ApkEntry>,
    val splitSets: Map<String, ApkSplitSet> = emptyMap(),
) {
    fun entryFor(uri: String): ApkEntry? = entries[uri]

    fun splitSetFor(uri: String): ApkSplitSet? = splitSets[uri]
}

data class ApkPrepared(
    val preparation: ApkPreparation,
    val stagedFiles: Map<String, File>,
    val sessionDir: File,
)

enum class ApkInstallOutcome {
    STARTED,
    NEEDS_PERMISSION,
    FAILED,
    CHANGED,
}

enum class ApkRestage {
    OK,
    CHANGED,
    FAILED,
}

@StringRes
fun apkFailureLabel(failure: ApkFailure): Int =
    when (failure) {
        ApkFailure.OVERSIZED -> R.string.viewer_apk_error_oversized
        ApkFailure.UNREADABLE -> R.string.viewer_apk_error_unreadable
        ApkFailure.NOT_APK -> R.string.viewer_apk_error_not_apk
        ApkFailure.UNSIGNED -> R.string.viewer_apk_error_unsigned
        ApkFailure.SPLIT_INCOMPLETE -> R.string.viewer_apk_error_split_incomplete
        ApkFailure.SPLIT_MISMATCH -> R.string.viewer_apk_error_split_mismatch
    }

/** Known permissions get a user-facing label; unknown names stay visible as-is. */
fun viewerPermissionLabelRes(permission: String): Int? =
    when (permission) {
        "android.permission.CAMERA" -> R.string.viewer_perm_camera
        "android.permission.RECORD_AUDIO" -> R.string.viewer_perm_microphone
        "android.permission.ACCESS_FINE_LOCATION" -> R.string.viewer_perm_fine_location
        "android.permission.ACCESS_COARSE_LOCATION" -> R.string.viewer_perm_location
        "android.permission.READ_CONTACTS",
        "android.permission.WRITE_CONTACTS" -> R.string.viewer_perm_contacts
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        "android.permission.MANAGE_EXTERNAL_STORAGE" -> R.string.viewer_perm_storage
        "android.permission.READ_MEDIA_IMAGES",
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.READ_MEDIA_AUDIO",
        "android.permission.READ_MEDIA_VISUAL_USER_SELECTED" -> R.string.viewer_perm_media
        "android.permission.POST_NOTIFICATIONS" -> R.string.viewer_perm_notifications
        "android.permission.INTERNET" -> R.string.viewer_perm_internet
        "android.permission.ACCESS_NETWORK_STATE" -> R.string.viewer_perm_network_state
        "android.permission.REQUEST_INSTALL_PACKAGES" -> R.string.viewer_perm_install_packages
        "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
        "android.permission.FOREGROUND_SERVICE_MICROPHONE" -> R.string.viewer_perm_foreground_service
        "android.permission.WAKE_LOCK" -> R.string.viewer_perm_wake_lock
        "android.permission.VIBRATE" -> R.string.viewer_perm_vibrate
        "android.permission.BLUETOOTH",
        "android.permission.BLUETOOTH_ADMIN",
        "android.permission.BLUETOOTH_CONNECT",
        "android.permission.BLUETOOTH_SCAN" -> R.string.viewer_perm_bluetooth
        "android.permission.READ_CALENDAR",
        "android.permission.WRITE_CALENDAR" -> R.string.viewer_perm_calendar
        "android.permission.READ_SMS",
        "android.permission.SEND_SMS",
        "android.permission.RECEIVE_SMS" -> R.string.viewer_perm_sms
        "android.permission.READ_PHONE_STATE",
        "android.permission.CALL_PHONE" -> R.string.viewer_perm_phone
        "android.permission.MODIFY_AUDIO_SETTINGS" -> R.string.viewer_perm_audio
        else -> null
    }

/**
 * Bounded local APK validation, staging, PackageManager inspection and split
 * grouping (ADR-0297 Phase 4). Bytes are copied to app-private cache only so
 * PackageManager can parse a real path and the system installer can read one
 * temporary content URI; nothing is installed by this object.
 */
object ViewerApk {
    const val SESSION_DIR = "viewer-apk"
    const val MAX_APK_BYTES = 256L * 1024 * 1024
    const val MAX_SET_BYTES = 512L * 1024 * 1024
    const val MAX_ZIP_ENTRIES = 100_000
    const val MAX_UNPACKED_BYTES = 2L * 1024 * 1024 * 1024
    const val MAX_COMPONENT_ITEMS = 50
    const val MAX_SIGNERS = 16
    private const val MAX_SIZE_CACHE_AGE_MS = 24L * 60 * 60 * 1000

    private val PACKAGE_CHARS = Regex("[A-Za-z0-9_.]+")

    sealed interface StagedFile {
        data class Ok(val file: File, val sizeBytes: Long, val sha256: String) : StagedFile

        data class Failed(val failure: ApkFailure) : StagedFile
    }

    sealed interface ZipCheck {
        data class Ok(val unpackedBytes: Long) : ZipCheck

        data object Oversized : ZipCheck

        data object Invalid : ZipCheck
    }

    fun newToken(): String = UUID.randomUUID().toString().replace("-", "").lowercase(Locale.ROOT)

    fun isSafeToken(token: String?): Boolean =
        token != null && token.length == 32 && token.all { it in '0'..'9' || it in 'a'..'f' }

    fun createSession(cacheDir: File): File {
        val root = File(cacheDir, SESSION_DIR)
        if (!root.exists()) root.mkdirs()
        val session = File(root, newToken())
        if (!session.exists()) session.mkdirs()
        return session
    }

    fun cleanupSession(session: File?) {
        if (session == null) return
        runCatching {
            if (session.isDirectory) session.deleteRecursively() else session.delete()
        }
    }

    fun cleanupSessionByToken(cacheDir: File, token: String?) {
        if (!isSafeToken(token)) return
        cleanupSession(File(File(cacheDir, SESSION_DIR), token ?: return))
    }

    fun cleanupExpired(
        cacheDir: File,
        maxAgeMs: Long = MAX_SIZE_CACHE_AGE_MS,
        now: Long = System.currentTimeMillis(),
    ) {
        val root = File(cacheDir, SESSION_DIR)
        val children = root.listFiles() ?: return
        val cutoff = now - maxAgeMs
        for (child in children) {
            if (!child.isDirectory || !isSafeToken(child.name)) continue
            val stamp = child.lastModified()
            if (stamp > 0 && stamp < cutoff) runCatching { child.deleteRecursively() }
        }
    }

    /**
     * Stages the selected APK files and inspects each one. The caller owns the
     * returned session directory and must remove it on close/trim.
     */
    fun prepare(context: Context, apkFiles: List<ViewerFile>, cacheDir: File): ApkPrepared {
        cleanupExpired(cacheDir)
        val session = createSession(cacheDir)
        val entries = LinkedHashMap<String, ApkEntry>()
        val staged = LinkedHashMap<String, File>()
        var totalBytes = 0L

        for ((index, file) in apkFiles.withIndex()) {
            val declared = file.sizeBytes
            if (
                declared != null &&
                    (declared < 0 ||
                        declared > MAX_APK_BYTES ||
                        totalBytes > MAX_SET_BYTES - declared)
            ) {
                entries[file.uri] = ApkEntry.Failed(ApkFailure.OVERSIZED)
                continue
            }
            val target = File(session, "$index.apk")
            when (val stagedFile = stageContent(context, file.uri, target)) {
                is StagedFile.Failed -> {
                    entries[file.uri] = ApkEntry.Failed(stagedFile.failure)
                }
                is StagedFile.Ok -> {
                    if (
                        stagedFile.sizeBytes > MAX_APK_BYTES ||
                            totalBytes > MAX_SET_BYTES - stagedFile.sizeBytes
                    ) {
                        target.delete()
                        entries[file.uri] = ApkEntry.Failed(ApkFailure.OVERSIZED)
                        continue
                    }
                    totalBytes += stagedFile.sizeBytes
                    val zip =
                        when (val check = inspectArchive(target)) {
                            is ZipCheck.Ok -> check
                            ZipCheck.Oversized -> {
                                target.delete()
                                entries[file.uri] = ApkEntry.Failed(ApkFailure.OVERSIZED)
                                null
                            }
                            ZipCheck.Invalid -> {
                                target.delete()
                                entries[file.uri] = ApkEntry.Failed(ApkFailure.NOT_APK)
                                null
                            }
                        }
                    if (zip != null) {
                        val inspected =
                            inspectPackage(
                                context = context,
                                file = file,
                                stagedFile = target,
                                sha256 = stagedFile.sha256,
                                unpackedBytes = zip.unpackedBytes,
                            )
                        when (inspected) {
                            is ApkEntry.Ready -> {
                                entries[file.uri] = inspected
                                staged[file.uri] = target
                            }
                            is ApkEntry.Failed -> {
                                target.delete()
                                entries[file.uri] = inspected
                            }
                        }
                    }
                }
            }
        }

        val preparation = group(entries)
        for ((uri, entry) in preparation.entries) {
            if (entry is ApkEntry.Failed) {
                staged.remove(uri)?.delete()
            }
        }
        return ApkPrepared(preparation, staged, session)
    }

    /**
     * Copies from a content URI while hashing. `maxBytes` is a parameter so the
     * JVM fixture tests can prove the cap without a 256 MiB file.
     */
    fun stageContent(
        context: Context,
        rawUri: String,
        target: File,
        maxBytes: Long = MAX_APK_BYTES,
    ): StagedFile {
        val input =
            try {
                context.contentResolver.openInputStream(Uri.parse(rawUri))
            } catch (_: SecurityException) {
                return StagedFile.Failed(ApkFailure.UNREADABLE)
            } catch (_: IOException) {
                return StagedFile.Failed(ApkFailure.UNREADABLE)
            } catch (_: Exception) {
                return StagedFile.Failed(ApkFailure.UNREADABLE)
            } ?: return StagedFile.Failed(ApkFailure.UNREADABLE)
        return input.use { copyAndHash(it, target, maxBytes) }
    }

    fun copyAndHash(input: InputStream, target: File, maxBytes: Long = MAX_APK_BYTES): StagedFile {
        val parent = target.parentFile
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return StagedFile.Failed(ApkFailure.UNREADABLE)
        }
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            var total = 0L
            var idle = 0
            FileOutputStream(target).use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) {
                        idle += 1
                        if (idle >= 8) {
                            target.delete()
                            return StagedFile.Failed(ApkFailure.UNREADABLE)
                        }
                        continue
                    }
                    idle = 0
                    if (total > maxBytes - count) {
                        output.close()
                        target.delete()
                        return StagedFile.Failed(ApkFailure.OVERSIZED)
                    }
                    total += count
                    digest.update(buffer, 0, count)
                    output.write(buffer, 0, count)
                }
                output.flush()
            }
            StagedFile.Ok(target, total, hexLower(digest.digest()))
        } catch (_: Exception) {
            target.delete()
            StagedFile.Failed(ApkFailure.UNREADABLE)
        }
    }

    /**
     * Re-stages the bytes if the cached copy is missing or was cleared, and
     * refuses to hand the installer different bytes from the inspected archive.
     */
    fun ensureStaged(
        context: Context,
        rawUri: String,
        target: File,
        expectedSha256: String,
    ): ApkRestage {
        if (target.isFile) {
            val existing = try {
                hashFile(target)
            } catch (_: Exception) {
                null
            }
            if (existing == expectedSha256) return ApkRestage.OK
            target.delete()
        }
        return when (val staged = stageContent(context, rawUri, target)) {
            is StagedFile.Failed -> ApkRestage.FAILED
            is StagedFile.Ok ->
                if (staged.sha256 == expectedSha256) {
                    ApkRestage.OK
                } else {
                    target.delete()
                    ApkRestage.CHANGED
                }
        }
    }

    fun hashFile(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (count > 0) digest.update(buffer, 0, count)
            }
        }
        return hexLower(digest.digest())
    }

    /** Validates the zip structure and central directory without inflating entries. */
    fun inspectArchive(
        file: File,
        maxEntries: Int = MAX_ZIP_ENTRIES,
        maxUnpackedBytes: Long = MAX_UNPACKED_BYTES,
    ): ZipCheck {
        return try {
            ZipFile(file).use { zip ->
                var count = 0
                var total = 0L
                var manifest: java.util.zip.ZipEntry? = null
                val entries = zip.entries()
                while (entries.hasMoreElements()) {
                    val entry = entries.nextElement()
                    count += 1
                    if (count > maxEntries) return ZipCheck.Oversized
                    val name = entry.name ?: ""
                    if (name == "AndroidManifest.xml" && !entry.isDirectory) manifest = entry
                    val size = entry.size
                    if (size < 0) return ZipCheck.Invalid
                    if (size > 0) {
                        if (size > maxUnpackedBytes || total > maxUnpackedBytes - size) {
                            return ZipCheck.Oversized
                        }
                        total += size
                    }
                    if (
                        !entry.isDirectory &&
                            entry.method != java.util.zip.ZipEntry.STORED &&
                            entry.method != java.util.zip.ZipEntry.DEFLATED
                    ) {
                        return ZipCheck.Invalid
                    }
                }
                val manifestEntry = manifest ?: return ZipCheck.Invalid
                zip.getInputStream(manifestEntry).use { input ->
                    if (input.read() < 0) return ZipCheck.Invalid
                }
                ZipCheck.Ok(total)
            }
        } catch (_: Exception) {
            ZipCheck.Invalid
        }
    }

    fun inspectPackage(
        context: Context,
        file: ViewerFile,
        stagedFile: File,
        sha256: String,
        unpackedBytes: Long?,
    ): ApkEntry {
        val pm = context.packageManager
        val info = archiveInfo(pm, stagedFile.absolutePath)
            ?: return ApkEntry.Failed(ApkFailure.NOT_APK)
        return buildArtifact(
            pm = pm,
            info = info,
            uri = file.uri,
            displayName = file.displayName,
            stagedPath = stagedFile.absolutePath,
            archiveBytes = stagedFile.length(),
            unpackedBytes = unpackedBytes,
            sha256 = sha256,
        )
    }

    @Suppress("DEPRECATION")
    private fun archiveInfo(pm: PackageManager, path: String): PackageInfo? {
        val flags =
            PackageManager.GET_PERMISSIONS or
                PackageManager.GET_ACTIVITIES or
                PackageManager.GET_SERVICES or
                PackageManager.GET_RECEIVERS or
                PackageManager.GET_PROVIDERS or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
                } else {
                    PackageManager.GET_SIGNATURES
                }
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                pm.getPackageArchiveInfo(path, flags)
            }
        } catch (_: Exception) {
            null
        } catch (_: OutOfMemoryError) {
            null
        }
    }

    /**
     * Turns one PackageManager archive record into the screen's normalized
     * details. Kept public so the JVM/Robolectric tests can exercise the whole
     * mapping with fabricated PackageInfo fixture fields.
     */
    @Suppress("DEPRECATION")
    fun buildArtifact(
        pm: PackageManager,
        info: PackageInfo,
        uri: String,
        displayName: String,
        stagedPath: String,
        archiveBytes: Long,
        unpackedBytes: Long?,
        sha256: String,
    ): ApkEntry {
        val packageName = sanitizePackageName(info.packageName)
            ?: return ApkEntry.Failed(ApkFailure.NOT_APK)
        val appInfo = info.applicationInfo ?: return ApkEntry.Failed(ApkFailure.NOT_APK)
        val versionCode =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                info.versionCode.toLong()
            }
        if (versionCode < 0) return ApkEntry.Failed(ApkFailure.NOT_APK)

        appInfo.sourceDir = stagedPath
        appInfo.publicSourceDir = stagedPath
        val label =
            runCatching { appInfo.loadLabel(pm)?.toString() }.getOrNull()?.let(::sanitizeLabel)
        val icon =
            runCatching { appInfo.loadIcon(pm) }.getOrNull()?.let(::drawableToIconBitmap)
        val components = collectComponents(info)
        val signers = extractSigners(info)
        if (signers.isEmpty()) return ApkEntry.Failed(ApkFailure.UNSIGNED)

        val permissions =
            info.requestedPermissions
                ?.asSequence()
                ?.filterNotNull()
                ?.mapNotNull(::sanitizePermission)
                ?.distinct()
                ?.sorted()
                ?.toList()
                .orEmpty()
        val splitName =
            sanitizeLabel(
                info.splitNames?.firstOrNull { !it.isNullOrBlank() }
                    ?: appInfo.splitNames?.firstOrNull { !it.isNullOrBlank() }
            )
        return ApkEntry.Ready(
            ApkArtifact(
                uri = uri,
                displayName = displayName,
                archiveBytes = archiveBytes.coerceAtLeast(0L),
                unpackedBytes = unpackedBytes?.coerceAtLeast(0L),
                sha256 = sha256,
                packageName = packageName,
                versionName = sanitizeLabel(info.versionName),
                versionCode = versionCode,
                minSdk = appInfo.minSdkVersion.coerceAtLeast(0),
                targetSdk = appInfo.targetSdkVersion.coerceAtLeast(0),
                label = label,
                icon = icon,
                permissions = permissions,
                components = components.items,
                componentCounts = components.counts,
                componentsTruncated = components.truncated,
                signers = signers,
                splitName = splitName,
                debuggable = (appInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0,
            )
        )
    }

    private data class ComponentBox(
        val counts: ApkComponentCounts,
        val items: List<ApkComponent>,
        val truncated: Boolean,
    )

    private fun collectComponents(info: PackageInfo): ComponentBox {
        val activities = info.activities?.filterNotNull().orEmpty()
        val services = info.services?.filterNotNull().orEmpty()
        val receivers = info.receivers?.filterNotNull().orEmpty()
        val providers = info.providers?.filterNotNull().orEmpty()
        val counts =
            ApkComponentCounts(
                activities = activities.size,
                services = services.size,
                receivers = receivers.size,
                providers = providers.size,
            )
        val all =
            ArrayList<ApkComponent>(
                counts.activities + counts.services + counts.receivers + counts.providers
            )
        for (activity in activities) {
            sanitizeComponentName(activity.name)?.let {
                all.add(ApkComponent(ApkComponentKind.ACTIVITY, it, activity.exported))
            }
        }
        for (service in services) {
            sanitizeComponentName(service.name)?.let {
                all.add(ApkComponent(ApkComponentKind.SERVICE, it, service.exported))
            }
        }
        for (receiver in receivers) {
            sanitizeComponentName(receiver.name)?.let {
                all.add(ApkComponent(ApkComponentKind.RECEIVER, it, receiver.exported))
            }
        }
        for (provider in providers) {
            sanitizeComponentName(provider.name)?.let {
                all.add(ApkComponent(ApkComponentKind.PROVIDER, it, provider.exported))
            }
        }
        val distinct = all.distinctBy { it.kind to it.name }
        val truncated = distinct.size > MAX_COMPONENT_ITEMS
        return ComponentBox(counts, distinct.take(MAX_COMPONENT_ITEMS), truncated)
    }

    @Suppress("DEPRECATION")
    private fun extractSigners(info: PackageInfo): List<ApkSigner> {
        val modern =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val signing = info.signingInfo
                when {
                    signing == null -> emptyList()
                    signing.hasMultipleSigners() ->
                        signing.apkContentsSigners?.filterNotNull().orEmpty().toList()
                    else ->
                        signing.apkContentsSigners?.filterNotNull().orEmpty().toList().ifEmpty {
                            signing.signingCertificateHistory?.filterNotNull().orEmpty().toList()
                        }
                }
            } else {
                emptyList()
            }
        val signatures =
            modern.ifEmpty { info.signatures?.filterNotNull().orEmpty().toList() }
        return signatures
            .mapNotNull { signature ->
                val encoded = signatureBytes(signature) ?: return@mapNotNull null
                if (encoded.isEmpty()) return@mapNotNull null
                ApkSigner(
                    sha256 = fingerprint(encoded, "SHA-256"),
                    sha1 = fingerprint(encoded, "SHA-1"),
                )
            }
            .distinctBy { it.sha256 }
            .take(MAX_SIGNERS)
    }

    private fun signatureBytes(signature: Signature): ByteArray? =
        runCatching { signature.toByteArray() }.getOrNull()

    private fun drawableToIconBitmap(drawable: Drawable): Bitmap? =
        try {
            val size = 96
            val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            drawable.setBounds(0, 0, size, size)
            drawable.draw(canvas)
            bitmap
        } catch (_: Throwable) {
            null
        }

    /**
     * Groups inspected archives into split sets when a base and its splits were
     * selected together; split APKs selected alone or mismatched versions and
     * signers become an explicit failure instead of an installable entry.
     */
    fun group(entries: Map<String, ApkEntry>): ApkPreparation {
        val resultEntries = entries.toMutableMap()
        val splitSets = LinkedHashMap<String, ApkSplitSet>()
        val ready =
            entries.mapNotNull { (uri, entry) ->
                if (entry is ApkEntry.Ready) uri to entry.artifact else null
            }
        val byPackage = ready.groupBy { it.second.packageName }
        for ((_, group) in byPackage) {
            if (group.size == 1) {
                val (uri, artifact) = group[0]
                if (isSplitArtifact(artifact)) {
                    resultEntries[uri] = ApkEntry.Failed(ApkFailure.SPLIT_INCOMPLETE)
                }
                continue
            }
            val splits = group.filter { isSplitArtifact(it.second) }
            if (splits.isEmpty()) continue
            val bases = group.filter { !isSplitArtifact(it.second) }
            if (bases.size != 1) {
                val failure =
                    if (bases.isEmpty()) {
                        ApkFailure.SPLIT_INCOMPLETE
                    } else {
                        ApkFailure.SPLIT_MISMATCH
                    }
                group.forEach { (uri, _) -> resultEntries[uri] = ApkEntry.Failed(failure) }
                continue
            }
            val base = bases[0]
            val sameVersion = group.all { it.second.versionCode == base.second.versionCode }
            val sameSigners =
                group.all { signerSet(it.second) == signerSet(base.second) }
            if (!sameVersion || !sameSigners) {
                group.forEach { (uri, _) ->
                    resultEntries[uri] = ApkEntry.Failed(ApkFailure.SPLIT_MISMATCH)
                }
                continue
            }
            val ordered =
                listOf(base) +
                    splits
                        .filter { it.first != base.first }
                        .sortedBy { it.second.splitName ?: it.second.displayName }
            val set = ApkSplitSet(ordered.map { it.first }, ordered.map { it.second })
            ordered.forEach { (uri, _) -> splitSets[uri] = set }
        }
        return ApkPreparation(resultEntries, splitSets)
    }

    private fun signerSet(artifact: ApkArtifact): Set<String> =
        artifact.signers.map { it.sha256 }.toSet()

    fun isSplitArtifact(artifact: ApkArtifact): Boolean =
        artifact.splitName != null || looksLikeSplitFileName(artifact.displayName)

    fun looksLikeSplitFileName(fileName: String): Boolean {
        val leaf = fileName.substringAfterLast('/').substringAfterLast('\\').lowercase(Locale.ROOT)
        if (!leaf.endsWith(".apk")) return false
        val stem = leaf.removeSuffix(".apk")
        if (stem == "base" || stem == "base-master") return false
        return stem.startsWith("split") ||
            stem.startsWith("config") ||
            stem.startsWith("base-")
    }

    fun fingerprint(encoded: ByteArray, algorithm: String): String {
        val digest = MessageDigest.getInstance(algorithm).digest(encoded)
        return hexLower(digest)
            .uppercase(Locale.ROOT)
            .chunked(2)
            .joinToString(":")
    }

    fun hexLower(bytes: ByteArray): String {
        val out = CharArray(bytes.size * 2)
        for (index in bytes.indices) {
            val value = bytes[index].toInt() and 0xFF
            out[index * 2] = HEX[value ushr 4]
            out[index * 2 + 1] = HEX[value and 0x0F]
        }
        return String(out)
    }

    fun sanitizePackageName(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty() || value.length > 255 || !PACKAGE_CHARS.matches(value)) return null
        if (!value.contains('.') || !value.first().isLetter()) return null
        if (value.split('.').any { it.isEmpty() }) return null
        return value
    }

    fun sanitizePermission(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty() || value.length > 200 || value.any { it.isISOControl() }) return null
        return value
    }

    private fun sanitizeComponentName(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        val cleaned = value.filterNot { it.isISOControl() }.trim().take(300)
        return cleaned.ifEmpty { null }
    }

    fun sanitizeLabel(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        val cleaned = value.filterNot { it.isISOControl() }.trim().take(128)
        return cleaned.ifEmpty { null }
    }

    private const val HEX = "0123456789abcdef"
}
