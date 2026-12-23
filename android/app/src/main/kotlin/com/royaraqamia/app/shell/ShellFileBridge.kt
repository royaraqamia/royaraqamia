package com.royaraqamia.app.shell

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * `window.RoyShellFile`: the bundled document's save-to-Downloads bridge.
 *
 * The page no longer navigates the WebView to a signed URL for a download —
 * that left the app for the system browser or media player on Android. This
 * bridge streams an http(s) URL (or bounded base64 bytes for generated files)
 * to app-private scratch space and then publishes it to the platform's
 * Downloads collection: MediaStore on API 29+, the app's external Downloads
 * directory on API 26-28 where no storage permission is declared.
 *
 * Calls are asynchronous through `window.__royaFileCallback(id, json)` so the
 * WebView bridge thread never blocks on the network. No cookie jar, session or
 * page header travels: the caller passes a short-lived signed URL, and the
 * bridge refuses credentials, other schemes and oversized bodies.
 */
class ShellFileBridge @JvmOverloads constructor(
    private val context: Context,
    private val emit: ScriptEmitter,
    private val bundledOrigin: () -> Boolean = { true },
) {
    fun interface ScriptEmitter {
        fun emit(script: String)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val appContext = context.applicationContext

    @JavascriptInterface
    fun call(id: String, method: String, payload: String) {
        scope.launch {
            val result = handle(method, payload)
            emit.emit(
                "window.__royaFileCallback && window.__royaFileCallback(" +
                    JSONObject.quote(id) +
                    ", " +
                    JSONObject.quote(result.toString()) +
                    ")"
            )
        }
    }

    fun close() {
        scope.cancel()
    }

    internal fun handle(method: String, payload: String): JSONObject {
        if (!bundledOrigin()) return error("forbidden")
        val body =
            try {
                if (payload.isBlank()) JSONObject() else JSONObject(payload)
            } catch (_: Exception) {
                return error("invalid")
            }
        return try {
            when (method) {
                "save" -> saveUrl(body)
                "saveBase64" -> saveBase64(body)
                else -> error("unknown_method")
            }
        } catch (_: Exception) {
            error("failed")
        }
    }

    private fun saveUrl(body: JSONObject): JSONObject {
        val rawUrl = body.optString("url", "").trim()
        if (!isAllowedUrl(rawUrl)) return error("invalid")
        val fileName = safeFileName(body.optString("fileName"))
        val mimeType = cleanMime(body.optString("mimeType"))
        val temp = scratchFile()
        try {
            downloadTo(rawUrl, temp)
            return publish(temp, fileName, mimeType)
        } finally {
            temp.delete()
        }
    }

    private fun saveBase64(body: JSONObject): JSONObject {
        val raw = body.optString("base64", "")
        if (raw.isEmpty() || raw.length > MAX_BASE64_CHARS) return error("too_large")
        val bytes =
            try {
                android.util.Base64.decode(raw, android.util.Base64.DEFAULT)
            } catch (_: Exception) {
                return error("invalid")
            }
        if (bytes.size > MAX_BYTES) return error("too_large")
        val fileName = safeFileName(body.optString("fileName"))
        val mimeType = cleanMime(body.optString("mimeType"))
        val temp = scratchFile()
        try {
            temp.outputStream().use { it.write(bytes) }
            return publish(temp, fileName, mimeType)
        } finally {
            temp.delete()
        }
    }

    private fun downloadTo(rawUrl: String, target: File) {
        val connection = URL(rawUrl).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = true
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept", "*/*")
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            val declared = connection.contentLengthLong
            if (declared > MAX_BYTES) throw IOException("too large")
            var total = 0L
            connection.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(BUFFER_BYTES)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > MAX_BYTES) throw IOException("too large")
                        output.write(buffer, 0, read)
                    }
                }
            }
        } finally {
            connection.disconnect()
        }
    }

    private fun publish(temp: File, fileName: String, mimeType: String): JSONObject {
        val finalName =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                publishToMediaStore(temp, fileName, mimeType)
            } else {
                publishToAppDownloads(temp, fileName)
            }
        return JSONObject().put("ok", true).put("fileName", finalName)
    }

    private fun publishToMediaStore(temp: File, fileName: String, mimeType: String): String {
        val resolver = appContext.contentResolver
        val collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        var attempt = 0
        while (attempt < MAX_COLLISION_ATTEMPTS) {
            val requested = numberedFileName(fileName, attempt)
            val values =
                ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, requested)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
            val uri = resolver.insert(collection, values) ?: throw IOException("insert failed")
            val stored =
                try {
                    displayNameOf(uri)
                } catch (error: Exception) {
                    runCatching { resolver.delete(uri, null, null) }
                    throw error
                }
            if (stored != null && stored != requested) {
                // Some providers, ColorOS among them, deduplicate by appending
                // " (1)" after the extension. Delete the pending row and ask
                // again with the suffix before the extension instead.
                runCatching { resolver.delete(uri, null, null) }
                attempt += 1
                continue
            }
            try {
                resolver.openOutputStream(uri)?.use { output ->
                    temp.inputStream().use { input -> input.copyTo(output, BUFFER_BYTES) }
                } ?: throw IOException("open failed")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                return stored ?: requested
            } catch (error: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                throw error
            }
        }
        throw IOException("name unavailable")
    }

    private fun displayNameOf(uri: Uri): String? {
        appContext.contentResolver
            .query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val column = cursor.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME)
                    if (column >= 0) return cursor.getString(column)
                }
            }
        return null
    }

    private fun publishToAppDownloads(temp: File, fileName: String): String {
        val base = appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            ?: File(appContext.filesDir, "downloads")
        if (!base.exists() && !base.mkdirs()) throw IOException("mkdir failed")
        val target = uniqueFile(base, fileName)
        temp.inputStream().use { input ->
            target.outputStream().use { output -> input.copyTo(output, BUFFER_BYTES) }
        }
        return target.name
    }

    private fun uniqueFile(dir: File, fileName: String): File {
        var candidate = File(dir, fileName)
        if (!candidate.exists()) return candidate
        var index = 1
        while (candidate.exists() && index < MAX_COLLISION_ATTEMPTS) {
            candidate = File(dir, numberedFileName(fileName, index))
            index += 1
        }
        if (candidate.exists()) throw IOException("name unavailable")
        return candidate
    }

    private fun scratchFile(): File {
        val dir = File(appContext.cacheDir, SCRATCH_DIR)
        if (!dir.exists()) dir.mkdirs()
        return File(dir, UUID.randomUUID().toString())
    }

    private fun error(code: String): JSONObject = JSONObject().put("ok", false).put("error", code)

    companion object {
        const val NAME = "RoyShellFile"
        const val SCRATCH_DIR = "shell-downloads"
        const val MAX_BYTES = 512L * 1024L * 1024L
        private const val MAX_BASE64_CHARS = 64 * 1024 * 1024
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 60_000
        private const val BUFFER_BYTES = 64 * 1024

        const val MAX_COLLISION_ATTEMPTS = 1_000

        internal fun numberedFileName(fileName: String, attempt: Int): String {
            if (attempt <= 0) return fileName
            val dot = fileName.lastIndexOf('.')
            val stem = if (dot > 0) fileName.substring(0, dot) else fileName
            val extension = if (dot > 0) fileName.substring(dot) else ""
            return "$stem ($attempt)$extension"
        }

        internal fun isAllowedUrl(raw: String): Boolean {
            if (raw.isEmpty() || raw.length > 8_192) return false
            val uri = runCatching { java.net.URI(raw) }.getOrNull() ?: return false
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return false
            if (!uri.userInfo.isNullOrEmpty()) return false
            return !uri.host.isNullOrEmpty()
        }

        internal fun safeFileName(raw: String?): String {
            val printable =
                raw.orEmpty().filter { character ->
                    val code = character.code
                    code >= 32 && code != 127
                }
            val leaf = printable.substringAfterLast('/').substringAfterLast('\\').trim().take(120)
            return leaf.ifEmpty { "download" }
        }

        internal fun cleanMime(raw: String?): String {
            val candidate = raw.orEmpty().trim().lowercase()
            return if (
                candidate.length in 1..120 &&
                candidate.count { it == '/' } == 1 &&
                candidate.all { it.isLetterOrDigit() || it == '/' || it == '-' || it == '.' || it == '+' }
            ) {
                candidate
            } else {
                "application/octet-stream"
            }
        }
    }
}
