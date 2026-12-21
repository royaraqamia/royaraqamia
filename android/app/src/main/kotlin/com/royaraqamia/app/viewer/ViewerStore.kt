package com.royaraqamia.app.viewer

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

enum class ViewerLanguage {
    SYSTEM,
    ARABIC,
    ENGLISH,
}

enum class ViewerThemeMode {
    SYSTEM,
    LIGHT,
    DARK,
}

data class ViewerSettings(
    val language: ViewerLanguage = ViewerLanguage.SYSTEM,
    val theme: ViewerThemeMode = ViewerThemeMode.SYSTEM,
)

data class ViewerRecent(
    val uriHash: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long?,
    val lastOpenedAt: Long,
    val kind: ViewerKind,
)

/** Playback position and duration only for audio/video; the URI stays hashed. */
data class ViewerResume(
    val uriHash: String,
    val positionMs: Long,
    val durationMs: Long,
    val updatedAt: Long,
)

/**
 * Viewer-private settings and recents under `noBackupFilesDir` (ADR-0297).
 * No file bytes are stored; `.env`, APK and credential-like names never enter
 * the recent list. Pure file I/O so the JVM tests can hold every rule.
 */
class ViewerStore(private val directory: File) {
    private val settingsFile = File(directory, "settings.json")
    private val recentsFile = File(directory, "recents.json")
    private val resumeFile = File(directory, "resume.json")
    private val installFile = File(directory, "install.json")
    private val folderFile = File(directory, "folder.json")

    @Synchronized
    fun loadSettings(): ViewerSettings {
        val text = readFile(settingsFile) ?: return ViewerSettings()
        return try {
            val json = JSONObject(text)
            ViewerSettings(
                language = enumValueOr(json.optString("language"), ViewerLanguage.SYSTEM),
                theme = enumValueOr(json.optString("theme"), ViewerThemeMode.SYSTEM),
            )
        } catch (_: Exception) {
            ViewerSettings()
        }
    }

    @Synchronized
    fun saveSettings(settings: ViewerSettings) {
        val json =
            JSONObject()
                .put("language", settings.language.name)
                .put("theme", settings.theme.name)
        writeAtomically(settingsFile, json.toString())
    }

    @Synchronized
    fun recordRecent(file: ViewerFile, now: Long = System.currentTimeMillis()) {
        if (file.loadError != null) return
        if (isSensitiveName(file.displayName, file.kind)) return
        val identity = uriHash(file.uri)
        val current = recents().filterNot { it.uriHash == identity }.toMutableList()
        current.add(
            0,
            ViewerRecent(
                uriHash = identity,
                displayName = file.displayName,
                mimeType = file.mimeType,
                sizeBytes = file.sizeBytes,
                lastOpenedAt = now,
                kind = file.kind,
            ),
        )
        val trimmed = current.take(MAX_RECENTS)
        val array = JSONArray()
        for (entry in trimmed) {
            array.put(
                JSONObject()
                    .put("uriHash", entry.uriHash)
                    .put("displayName", entry.displayName)
                    .put("mimeType", entry.mimeType)
                    .put("sizeBytes", entry.sizeBytes ?: JSONObject.NULL)
                    .put("lastOpenedAt", entry.lastOpenedAt)
                    .put("kind", entry.kind.name),
            )
        }
        writeAtomically(recentsFile, array.toString())
    }

    @Synchronized
    fun recents(): List<ViewerRecent> {
        val text = readFile(recentsFile) ?: return emptyList()
        return try {
            val array = JSONArray(text)
            buildList {
                for (index in 0 until array.length()) {
                    val json = array.optJSONObject(index) ?: continue
                    val uriHash = json.optString("uriHash")
                    val kind = enumValueOr(json.optString("kind"), ViewerKind.UNKNOWN)
                    val name = json.optString("displayName")
                    if (uriHash.isBlank() || isSensitiveName(name, kind)) continue
                    add(
                        ViewerRecent(
                            uriHash = uriHash,
                            displayName = name,
                            mimeType = json.optString("mimeType"),
                            sizeBytes = if (json.isNull("sizeBytes")) null else json.optLong("sizeBytes"),
                            lastOpenedAt = json.optLong("lastOpenedAt"),
                            kind = kind,
                        ),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun resumeFor(rawUri: String): Long {
        val identity = uriHash(rawUri)
        return resumeEntries().firstOrNull { it.uriHash == identity }?.positionMs ?: 0L
    }

    @Synchronized
    fun resumeEntries(): List<ViewerResume> {
        val text = readFile(resumeFile) ?: return emptyList()
        return try {
            val array = JSONArray(text)
            buildList {
                for (index in 0 until array.length()) {
                    val json = array.optJSONObject(index) ?: continue
                    val uriHash = json.optString("uriHash")
                    if (uriHash.isBlank()) continue
                    add(
                        ViewerResume(
                            uriHash = uriHash,
                            positionMs = json.optLong("positionMs").coerceAtLeast(0L),
                            durationMs = json.optLong("durationMs").coerceAtLeast(0L),
                            updatedAt = json.optLong("updatedAt"),
                        ),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun saveResume(
        rawUri: String,
        positionMs: Long,
        durationMs: Long,
        now: Long = System.currentTimeMillis(),
    ) {
        val identity = uriHash(rawUri)
        val current = resumeEntries().filterNot { it.uriHash == identity }.toMutableList()
        if (positionMs > 0L) {
            current.add(
                0,
                ViewerResume(
                    uriHash = identity,
                    positionMs = positionMs,
                    durationMs = durationMs.coerceAtLeast(0L),
                    updatedAt = now,
                ),
            )
        }
        val array = JSONArray()
        for (entry in current.take(MAX_RESUME)) {
            array.put(
                JSONObject()
                    .put("uriHash", entry.uriHash)
                    .put("positionMs", entry.positionMs)
                    .put("durationMs", entry.durationMs)
                    .put("updatedAt", entry.updatedAt),
            )
        }
        writeAtomically(resumeFile, array.toString())
    }

    @Synchronized
    fun clearRecents() {
        recentsFile.delete()
        resumeFile.delete()
    }

    /** Stores only the PackageInstaller status code, never a package or file name. */
    @Synchronized
    fun recordInstallResult(status: Int, now: Long = System.currentTimeMillis()) {
        val json = JSONObject().put("status", status).put("at", now)
        writeAtomically(installFile, json.toString())
    }

    /** Reads and clears the one pending installer result for the APK screen notice. */
    @Synchronized
    fun takeInstallResult(): Int? {
        val text = readFile(installFile) ?: return null
        installFile.delete()
        return try {
            val json = JSONObject(text)
            if (json.has("status")) json.optInt("status", Int.MIN_VALUE).takeIf { it != Int.MIN_VALUE } else null
        } catch (_: Exception) {
            null
        }
    }

    /** The one user-picked SAF tree grant kept for folder browsing and siblings. */
    @Synchronized
    fun folderGrant(): String? {
        val text = readFile(folderFile) ?: return null
        return try {
            val uri = JSONObject(text).optString("uri").trim()
            uri.takeIf { it.startsWith("content://", ignoreCase = true) && it.length <= 4096 }
        } catch (_: Exception) {
            null
        }
    }

    /** Saves the picked tree URI and returns the previous one for permission release. */
    @Synchronized
    fun saveFolderGrant(rawUri: String): String? {
        val previous = folderGrant()
        writeAtomically(folderFile, JSONObject().put("uri", rawUri).toString())
        return previous
    }

    @Synchronized
    fun clearFolderGrant(): String? {
        val previous = folderGrant()
        folderFile.delete()
        return previous
    }

    private fun readFile(file: File): String? =
        try {
            if (file.isFile) file.readText(Charsets.UTF_8) else null
        } catch (_: Exception) {
            null
        }

    private fun writeAtomically(target: File, contents: String) {
        try {
            if (!directory.exists()) directory.mkdirs()
            val temporary = File(directory, target.name + ".tmp")
            temporary.writeText(contents, Charsets.UTF_8)
            if (!temporary.renameTo(target)) {
                target.delete()
                if (!temporary.renameTo(target)) temporary.delete()
            }
        } catch (_: Exception) {
            // Recents and preferences are best-effort local state; a full disk
            // must not stop the viewer from opening a file.
        }
    }

    private inline fun <reified T : Enum<T>> enumValueOr(value: String?, fallback: T): T =
        try {
            if (value.isNullOrBlank()) fallback else enumValueOf<T>(value)
        } catch (_: Exception) {
            fallback
        }

    companion object {
        const val MAX_RECENTS = 50
        const val MAX_RESUME = 100

        private val CREDENTIAL_EXTENSIONS =
            setOf("pem", "key", "p12", "pfx", "jks", "keystore", "kdbx", "gpg", "asc")

        private val HEX = "0123456789abcdef".toCharArray()

        /** Recents keep only this SHA-256 identity, never the raw content URI. */
        fun uriHash(rawUri: String): String {
            val digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest(rawUri.toByteArray(Charsets.UTF_8))
            val out = CharArray(digest.size * 2)
            for (index in digest.indices) {
                val value = digest[index].toInt() and 0xFF
                out[index * 2] = HEX[value ushr 4]
                out[index * 2 + 1] = HEX[value and 0x0F]
            }
            return String(out)
        }

        private val CREDENTIAL_NAMES =
            setOf(
                "id_rsa",
                "id_dsa",
                "id_ecdsa",
                "id_ed25519",
                "credentials",
                "credentials.json",
                "secrets",
                "secrets.json",
            )

        fun isSensitiveName(fileName: String, kind: ViewerKind): Boolean {
            if (kind == ViewerKind.ENV || kind == ViewerKind.APK) return true
            val lower = fileName.lowercase()
            if (lower == ".env" || lower.startsWith(".env.") || lower == "env" || lower.endsWith(".env")) {
                return true
            }
            if (lower in CREDENTIAL_NAMES) return true
            return ViewerFormat.extensionOf(lower) in CREDENTIAL_EXTENSIONS
        }
    }
}
