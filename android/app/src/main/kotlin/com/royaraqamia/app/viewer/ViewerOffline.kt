package com.royaraqamia.app.viewer

import android.content.Context
import androidx.annotation.StringRes
import androidx.core.content.FileProvider
import com.royaraqamia.app.R
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import org.json.JSONArray
import org.json.JSONObject

enum class ViewerShelfError {
    QUOTA,
    LIMIT,
    IO,
}

@StringRes
fun viewerShelfErrorLabel(error: ViewerShelfError): Int =
    when (error) {
        ViewerShelfError.QUOTA -> R.string.viewer_offline_quota
        ViewerShelfError.LIMIT -> R.string.viewer_offline_limit
        ViewerShelfError.IO -> R.string.viewer_offline_failed
    }

data class ViewerDownload(
    val id: String,
    val fileName: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val host: String,
    val kind: ViewerKind,
    val savedAt: Long,
)

sealed interface ViewerShelfSave {
    data class Saved(val entry: ViewerDownload) : ViewerShelfSave

    data class Failed(val error: ViewerShelfError) : ViewerShelfSave
}

/**
 * A user-managed, app-private offline shelf (ADR-0297 Phase 5). It stores only
 * explicit per-file copies with a visible total quota, keeps the host and
 * cleaned display name but never the source URL, and times/clears entries
 * without touching the original remote file.
 */
class ViewerOfflineShelf(private val directory: File) {
    private val indexFile = File(directory, "index.json")
    private val filesDir = File(directory, "files")

    @Synchronized
    fun entries(): List<ViewerDownload> {
        val text = readFile(indexFile) ?: return emptyList()
        return try {
            val array = JSONArray(text)
            buildList {
                for (index in 0 until array.length()) {
                    val json = array.optJSONObject(index) ?: continue
                    val id = json.optString("id")
                    val fileName = json.optString("fileName")
                    val displayName = ViewerApk.sanitizeLabel(json.optString("displayName"))
                    val host = ViewerApk.sanitizeLabel(json.optString("host")) ?: ""
                    if (id.isEmpty() || fileName.isEmpty() || displayName == null) continue
                    if (!isSafeId(id) || !isSafeFileName(fileName)) continue
                    val kind = runCatching { ViewerKind.valueOf(json.optString("kind")) }
                        .getOrDefault(ViewerKind.UNKNOWN)
                    val entry =
                        ViewerDownload(
                            id = id,
                            fileName = fileName,
                            displayName = displayName,
                            mimeType = json.optString("mimeType"),
                            sizeBytes = json.optLong("sizeBytes").coerceAtLeast(0L),
                            host = host,
                            kind = kind,
                            savedAt = json.optLong("savedAt"),
                        )
                    if (File(filesDir, entry.fileName).isFile) add(entry)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun state(): ViewerDownloadShelfState {
        val list = entries()
        return ViewerDownloadShelfState(list, list.sumOf { it.sizeBytes }, QUOTA_BYTES)
    }

    fun totalBytes(): Long = state().totalBytes

    @Synchronized
    fun saveStream(
        input: InputStream,
        displayName: String,
        mimeType: String,
        host: String,
        kind: ViewerKind,
        maxBytes: Long = QUOTA_BYTES,
        now: Long = System.currentTimeMillis(),
    ): ViewerShelfSave {
        val current = entries()
        if (current.size >= MAX_ENTRIES) return ViewerShelfSave.Failed(ViewerShelfError.LIMIT)
        val used = current.sumOf { it.sizeBytes }
        val available = QUOTA_BYTES - used
        if (available <= 0L) return ViewerShelfSave.Failed(ViewerShelfError.QUOTA)
        val cap = minOf(maxBytes, available)
        if (!filesDir.exists() && !filesDir.mkdirs()) {
            return ViewerShelfSave.Failed(ViewerShelfError.IO)
        }
        val id = ViewerApk.newToken()
        val extension = ViewerRemote.extensionFor(displayName, mimeType)
        val fileName = "$id.$extension"
        val temporary = File(filesDir, "$id.part")
        val target = File(filesDir, fileName)
        var total = 0L
        try {
            var idle = 0
            FileOutputStream(temporary).use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) {
                        idle += 1
                        if (idle >= 8) {
                            temporary.delete()
                            return ViewerShelfSave.Failed(ViewerShelfError.IO)
                        }
                        continue
                    }
                    idle = 0
                    if (total > cap - count) {
                        output.close()
                        temporary.delete()
                        return ViewerShelfSave.Failed(ViewerShelfError.QUOTA)
                    }
                    total += count
                    output.write(buffer, 0, count)
                }
                output.flush()
            }
            if (!temporary.renameTo(target)) {
                temporary.copyTo(target, overwrite = true)
                temporary.delete()
            }
        } catch (_: Exception) {
            temporary.delete()
            target.delete()
            return ViewerShelfSave.Failed(ViewerShelfError.IO)
        }
        val safeName = ViewerApk.sanitizeLabel(displayName) ?: "download"
        val safeHost = ViewerApk.sanitizeLabel(host) ?: ""
        val entry =
            ViewerDownload(
                id = id,
                fileName = fileName,
                displayName = safeName,
                mimeType = mimeOf(mimeType),
                sizeBytes = total,
                host = safeHost,
                kind = kind,
                savedAt = now,
            )
        writeIndex(current + entry)
        return ViewerShelfSave.Saved(entry)
    }

    fun saveFile(
        source: File,
        displayName: String,
        mimeType: String,
        host: String,
        kind: ViewerKind,
        maxBytes: Long = QUOTA_BYTES,
        now: Long = System.currentTimeMillis(),
    ): ViewerShelfSave =
        try {
            source.inputStream().use { input ->
                saveStream(input, displayName, mimeType, host, kind, maxBytes, now)
            }
        } catch (_: Exception) {
            ViewerShelfSave.Failed(ViewerShelfError.IO)
        }

    @Synchronized
    fun delete(id: String): Boolean {
        if (!isSafeId(id)) return false
        val current = entries()
        val entry = current.firstOrNull { it.id == id } ?: return false
        File(filesDir, entry.fileName).delete()
        writeIndex(current.filterNot { it.id == id })
        return true
    }

    @Synchronized
    fun clear() {
        val current = entries()
        for (entry in current) File(filesDir, entry.fileName).delete()
        val children = filesDir.listFiles()
        if (children != null) {
            for (child in children) child.delete()
        }
        indexFile.delete()
    }

    fun open(context: Context, entry: ViewerDownload): ViewerFile {
        val file = File(filesDir, entry.fileName)
        val uri = FileProvider.getUriForFile(
            context,
            context.packageName + ".fileprovider",
            file,
        ).toString()
        val loaded = ViewerFiles.load(context, uri, entry.mimeType)
        return loaded.copy(
            displayName = entry.displayName,
            mimeType = entry.mimeType.ifBlank { loaded.mimeType },
            sizeBytes = entry.sizeBytes,
            sourceHost = entry.host.takeIf { it.isNotBlank() },
            sourceOffline = true,
        )
    }

    private fun writeIndex(entries: List<ViewerDownload>) {
        val array = JSONArray()
        for (entry in entries) {
            array.put(
                JSONObject()
                    .put("id", entry.id)
                    .put("fileName", entry.fileName)
                    .put("displayName", entry.displayName)
                    .put("mimeType", entry.mimeType)
                    .put("sizeBytes", entry.sizeBytes)
                    .put("host", entry.host)
                    .put("kind", entry.kind.name)
                    .put("savedAt", entry.savedAt)
            )
        }
        writeAtomically(indexFile, array.toString())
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
            // Best-effort shelf index; a failure leaves the existing index intact.
        }
    }

    private fun mimeOf(raw: String): String =
        ViewerRemote.normalizeMime(raw) ?: "application/octet-stream"

    companion object {
        const val QUOTA_BYTES = 512L * 1024 * 1024
        const val MAX_ENTRIES = 50
        private val SAFE_ID = Regex("[0-9a-f]{32}")
        private val SAFE_FILE = Regex("[0-9a-f]{32}\\.[a-z0-9]{1,12}")

        fun isSafeId(id: String): Boolean = SAFE_ID.matches(id)

        fun isSafeFileName(name: String): Boolean = SAFE_FILE.matches(name)
    }
}

data class ViewerDownloadShelfState(
    val entries: List<ViewerDownload>,
    val totalBytes: Long,
    val quotaBytes: Long,
)

/** Viewer-owned temporary cache accounting and clearing from the settings screen. */
object ViewerCache {
    private val DIRECTORIES = listOf(ViewerApk.SESSION_DIR, ViewerRemoteCache.SESSION_DIR)

    fun bytes(cacheDir: File): Long {
        var total = 0L
        for (name in DIRECTORIES) total += directorySize(File(cacheDir, name))
        return total
    }

    fun clear(cacheDir: File): Long {
        var freed = 0L
        for (name in DIRECTORIES) {
            val dir = File(cacheDir, name)
            freed += directorySize(dir)
            runCatching { if (dir.isDirectory) dir.deleteRecursively() else dir.delete() }
        }
        return freed
    }

    private fun directorySize(dir: File): Long {
        if (!dir.exists()) return 0L
        if (dir.isFile) return dir.length()
        var total = 0L
        val children = dir.listFiles() ?: return 0L
        for (child in children) total += directorySize(child)
        return total
    }
}
