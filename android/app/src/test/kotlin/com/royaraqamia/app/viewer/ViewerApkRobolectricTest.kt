package com.royaraqamia.app.viewer

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.ProviderInfo
import android.content.pm.ServiceInfo
import android.content.pm.Signature
import android.content.pm.SigningInfo
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ViewerApkRobolectricTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var root: File
    private lateinit var provider: ApkProvider

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        root = temporary.newFolder("provider")
        provider = ApkProvider(root)
        provider.attachInfo(context, ProviderInfo().apply { authority = AUTHORITY })
        ShadowContentResolver.registerProviderInternal(AUTHORITY, provider)
    }

    @After
    fun tearDown() {
        ShadowContentResolver.reset()
    }

    private fun uri(name: String) = "content://$AUTHORITY/$name"

    private fun viewerFile(uri: String, name: String, size: Long? = null) =
        ViewerFile(
            uri = uri,
            displayName = name,
            mimeType = "application/vnd.android.package-archive",
            sizeBytes = size,
            lastModified = null,
            kind = ViewerKind.APK,
        )

    private fun sampleInfo(
        packageName: String = "com.example.demo",
        label: String = "Demo App",
        signing: Boolean = true,
    ): PackageInfo {
        val appInfo =
            ApplicationInfo().apply {
                this.packageName = packageName
                nonLocalizedLabel = label
                minSdkVersion = 26
                targetSdkVersion = 36
                flags = ApplicationInfo.FLAG_DEBUGGABLE
            }
        val signature = Signature(byteArrayOf(1, 2, 3, 4))
        return PackageInfo().apply {
            this.packageName = packageName
            versionName = "1.2.3"
            setLongVersionCode(42L)
            applicationInfo = appInfo
            requestedPermissions =
                arrayOf(
                    "android.permission.INTERNET",
                    "android.permission.CAMERA",
                    "android.permission.CAMERA",
                    "com.example.CUSTOM_PERMISSION",
                )
            activities =
                arrayOf(
                    ActivityInfo().apply {
                        name = "$packageName.MainActivity"
                        exported = true
                    }
                )
            services =
                arrayOf(
                    ServiceInfo().apply {
                        name = "$packageName.SyncService"
                        exported = false
                    }
                )
            receivers =
                arrayOf(
                    ActivityInfo().apply {
                        name = "$packageName.BootReceiver"
                        exported = true
                    }
                )
            providers =
                arrayOf(
                    ProviderInfo().apply {
                        name = "$packageName.FilesProvider"
                        exported = false
                    }
                )
            if (signing) {
                val signing = SigningInfo()
                val shadow = Shadows.shadowOf(signing)
                shadow.setSignatures(arrayOf(signature))
                shadow.setPastSigningCertificates(arrayOf(signature))
                signingInfo = signing
            } else {
                signingInfo = null
                signatures = null
            }
        }
    }

    @Test
    fun `build artifact captures package sdk permissions components signers and hashes`() {
        val pm = context.packageManager
        val entry =
            ViewerApk.buildArtifact(
                pm = pm,
                info = sampleInfo(),
                uri = "content://$AUTHORITY/app.apk",
                displayName = "demo.apk",
                stagedPath = "/tmp/demo.apk",
                archiveBytes = 1234L,
                unpackedBytes = 5678L,
                sha256 = "abc123",
            ) as ApkEntry.Ready
        val artifact = entry.artifact
        assertEquals("com.example.demo", artifact.packageName)
        assertEquals("Demo App", artifact.label)
        assertEquals("1.2.3", artifact.versionName)
        assertEquals(42L, artifact.versionCode)
        assertEquals(26, artifact.minSdk)
        assertEquals(36, artifact.targetSdk)
        assertEquals(1234L, artifact.archiveBytes)
        assertEquals(5678L, artifact.unpackedBytes)
        assertEquals("abc123", artifact.sha256)
        assertTrue(artifact.debuggable)
        assertEquals(
            listOf("android.permission.CAMERA", "android.permission.INTERNET", "com.example.CUSTOM_PERMISSION"),
            artifact.permissions,
        )
        assertEquals(ApkComponentCounts(1, 1, 1, 1), artifact.componentCounts)
        assertEquals(4, artifact.components.size)
        assertEquals(
            ApkComponent(ApkComponentKind.ACTIVITY, "com.example.demo.MainActivity", true),
            artifact.components[0],
        )
        assertEquals(
            ApkComponent(ApkComponentKind.PROVIDER, "com.example.demo.FilesProvider", false),
            artifact.components[3],
        )
        assertEquals(1, artifact.signers.size)
        assertEquals(
            ViewerApk.fingerprint(byteArrayOf(1, 2, 3, 4), "SHA-256"),
            artifact.signers[0].sha256,
        )
        assertEquals(
            ViewerApk.fingerprint(byteArrayOf(1, 2, 3, 4), "SHA-1"),
            artifact.signers[0].sha1,
        )
        assertFalse(artifact.componentsTruncated)
    }

    @Test
    fun `unsigned archive is refused before install can be offered`() {
        val entry =
            ViewerApk.buildArtifact(
                pm = context.packageManager,
                info = sampleInfo(signing = false),
                uri = "content://$AUTHORITY/app.apk",
                displayName = "demo.apk",
                stagedPath = "/tmp/demo.apk",
                archiveBytes = 10L,
                unpackedBytes = 20L,
                sha256 = "abc",
            )
        assertEquals(ApkEntry.Failed(ApkFailure.UNSIGNED), entry)
    }

    @Test
    fun `invalid package name or missing application info is rejected`() {
        val invalid =
            ViewerApk.buildArtifact(
                pm = context.packageManager,
                info = sampleInfo(packageName = "not a package"),
                uri = "content://$AUTHORITY/app.apk",
                displayName = "demo.apk",
                stagedPath = "/tmp/demo.apk",
                archiveBytes = 10L,
                unpackedBytes = 20L,
                sha256 = "abc",
            )
        assertEquals(ApkEntry.Failed(ApkFailure.NOT_APK), invalid)

        val missingApp =
            PackageInfo().apply {
                packageName = "com.example.demo"
                applicationInfo = null
            }
        assertEquals(
            ApkEntry.Failed(ApkFailure.NOT_APK),
            ViewerApk.buildArtifact(
                pm = context.packageManager,
                info = missingApp,
                uri = "content://$AUTHORITY/app.apk",
                displayName = "demo.apk",
                stagedPath = "/tmp/demo.apk",
                archiveBytes = 10L,
                unpackedBytes = 20L,
                sha256 = "abc",
            ),
        )
    }

    @Test
    fun `component list is capped while exact counts stay visible`() {
        val info = sampleInfo()
        info.activities =
            Array(60) { index ->
                ActivityInfo().apply {
                    name = "com.example.demo.Activity$index"
                    exported = index % 2 == 0
                }
            }
        info.services = emptyArray()
        info.receivers = emptyArray()
        info.providers = emptyArray()
        val artifact =
            (ViewerApk.buildArtifact(
                pm = context.packageManager,
                info = info,
                uri = "content://$AUTHORITY/many.apk",
                displayName = "many.apk",
                stagedPath = "/tmp/many.apk",
                archiveBytes = 10L,
                unpackedBytes = 20L,
                sha256 = "abc",
            ) as ApkEntry.Ready).artifact
        assertEquals(60, artifact.componentCounts.activities)
        assertEquals(ViewerApk.MAX_COMPONENT_ITEMS, artifact.components.size)
        assertTrue(artifact.componentsTruncated)
    }

    @Test
    fun `split name from archive metadata is carried on the artifact`() {
        val info = sampleInfo()
        info.splitNames = arrayOf("config.arm64_v8a")
        val artifact =
            (ViewerApk.buildArtifact(
                pm = context.packageManager,
                info = info,
                uri = "content://$AUTHORITY/split.apk",
                displayName = "document",
                stagedPath = "/tmp/split.apk",
                archiveBytes = 10L,
                unpackedBytes = 20L,
                sha256 = "abc",
            ) as ApkEntry.Ready).artifact
        assertEquals("config.arm64_v8a", artifact.splitName)
        assertTrue(ViewerApk.isSplitArtifact(artifact))
    }

    @Test
    fun `staging restages missing bytes and refuses changed ones`() {
        val bytes = "apk-bytes".toByteArray()
        File(root, "app.apk").writeBytes(bytes)
        val expected = sha256(bytes)
        val target = File(temporary.newFolder("stage"), "0.apk")

        assertEquals(ApkRestage.OK, ViewerApk.ensureStaged(context, uri("app.apk"), target, expected))
        assertEquals("apk-bytes", target.readText())

        target.delete()
        File(root, "app.apk").writeBytes("different-bytes".toByteArray())
        assertEquals(
            ApkRestage.CHANGED,
            ViewerApk.ensureStaged(context, uri("app.apk"), target, expected),
        )
        assertFalse(target.exists())
    }

    @Test
    fun `staging missing provider bytes fails without keeping a file`() {
        val target = File(temporary.newFolder("missing"), "0.apk")
        assertEquals(
            ApkRestage.FAILED,
            ViewerApk.ensureStaged(context, uri("missing.apk"), target, "abc"),
        )
        assertFalse(target.exists())
    }

    @Test
    fun `prepare rejects oversized declared files before reading`() {
        val cache = temporary.newFolder("cache")
        val result =
            ViewerApk.prepare(
                context,
                listOf(viewerFile(uri("big.apk"), "big.apk", ViewerApk.MAX_APK_BYTES + 1)),
                cache,
            )
        assertEquals(
            ApkEntry.Failed(ApkFailure.OVERSIZED),
            result.preparation.entryFor(uri("big.apk")),
        )
        assertTrue(result.stagedFiles.isEmpty())
        ViewerApk.cleanupSession(result.sessionDir)
    }

    @Test
    fun `prepare rejects malformed archive and removes its staged copy`() {
        File(root, "broken.apk").writeText("not a zip archive")
        val cache = temporary.newFolder("cache-broken")
        val result =
            ViewerApk.prepare(
                context,
                listOf(viewerFile(uri("broken.apk"), "broken.apk")),
                cache,
            )
        assertEquals(
            ApkEntry.Failed(ApkFailure.NOT_APK),
            result.preparation.entryFor(uri("broken.apk")),
        )
        assertTrue(result.stagedFiles.isEmpty())
        val staged = result.sessionDir.listFiles().orEmpty()
        assertTrue(staged.isEmpty())
        ViewerApk.cleanupSession(result.sessionDir)
    }

    @Test
    fun `prepare accepts a zip with a manifest but refuses unparseable PackageManager metadata`() {
        val file = File(root, "fake.apk")
        ZipOutputStream(file.outputStream()).use { output ->
            output.putNextEntry(ZipEntry("AndroidManifest.xml"))
            output.write(byteArrayOf(1, 2, 3))
            output.closeEntry()
        }
        val cache = temporary.newFolder("cache-fake")
        val result =
            ViewerApk.prepare(
                context,
                listOf(viewerFile(uri("fake.apk"), "fake.apk")),
                cache,
            )
        assertNotNull(result.preparation.entryFor(uri("fake.apk")))
        assertTrue(result.preparation.entryFor(uri("fake.apk")) is ApkEntry.Failed)
        assertFalse(result.sessionDir.listFiles().orEmpty().any { it.name.endsWith(".apk") })
        ViewerApk.cleanupSession(result.sessionDir)
    }

    @Test
    fun `store keeps only the installer status code until read`() {
        val directory = temporary.newFolder("store")
        val store = ViewerStore(directory)
        assertEquals(null, store.takeInstallResult())
        store.recordInstallResult(0, now = 12L)
        assertEquals(0, store.takeInstallResult())
        assertEquals(null, store.takeInstallResult())
        assertFalse(File(directory, "install.json").exists())
        store.recordInstallResult(2)
        val saved = File(directory, "install.json").readText()
        assertTrue(saved.contains("\"status\":2"))
        assertFalse(saved.contains("com.example"))
    }

    @Test
    fun `install receiver cleans the staged session and records only the status`() {
        val store = ViewerStore(File(context.noBackupFilesDir, "viewer"))
        store.takeInstallResult()
        val session = ViewerApk.createSession(context.cacheDir)
        File(session, "0.apk").writeText("staged")
        val token = session.name
        ViewerInstallReceiver().onReceive(
            context,
            Intent(ViewerApkInstaller.ACTION_INSTALL_RESULT)
                .putExtra(ViewerApkInstaller.EXTRA_TOKEN, token)
                .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_SUCCESS),
        )
        assertFalse(session.exists())
        assertEquals(PackageInstaller.STATUS_SUCCESS, store.takeInstallResult())
        val saved = File(context.noBackupFilesDir, "viewer/install.json").let {
            if (it.exists()) it.readText() else ""
        }
        assertFalse(saved.contains(token))
    }

    @Test
    fun `install receiver cleans on cancel and on an unlaunchable pending action`() {
        val store = ViewerStore(File(context.noBackupFilesDir, "viewer"))
        store.takeInstallResult()
        val cancelled = ViewerApk.createSession(context.cacheDir)
        ViewerInstallReceiver().onReceive(
            context,
            Intent(ViewerApkInstaller.ACTION_INSTALL_RESULT)
                .putExtra(ViewerApkInstaller.EXTRA_TOKEN, cancelled.name)
                .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE_ABORTED),
        )
        assertFalse(cancelled.exists())
        assertEquals(PackageInstaller.STATUS_FAILURE_ABORTED, store.takeInstallResult())

        val pending = ViewerApk.createSession(context.cacheDir)
        ViewerInstallReceiver().onReceive(
            context,
            Intent(ViewerApkInstaller.ACTION_INSTALL_RESULT)
                .putExtra(ViewerApkInstaller.EXTRA_TOKEN, pending.name)
                .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_PENDING_USER_ACTION),
        )
        assertFalse(pending.exists())
        assertEquals(PackageInstaller.STATUS_FAILURE, store.takeInstallResult())
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256")
            .digest(bytes)
            .joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 0xFF) }

    private class ApkProvider(private val directory: File) : ContentProvider() {
        override fun onCreate(): Boolean = true

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?,
        ): Cursor? = null

        override fun getType(uri: Uri): String = "application/vnd.android.package-archive"

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            val file = File(directory, requireNotNull(uri.lastPathSegment))
            if (!file.exists()) throw java.io.FileNotFoundException(uri.toString())
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        override fun insert(uri: Uri, values: ContentValues?): Uri? = null

        override fun delete(
            uri: Uri,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0

        override fun update(
            uri: Uri,
            values: ContentValues?,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0
    }

    companion object {
        private const val AUTHORITY = "com.royaraqamia.test.apk"
    }
}
