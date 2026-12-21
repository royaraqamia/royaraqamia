package com.royaraqamia.app.viewer

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.util.Base64
import java.util.Locale

sealed interface ViewerBridgeSource {
    data class Url(val url: String) : ViewerBridgeSource

    data class DataUrl(val value: String) : ViewerBridgeSource

    data class Text(val value: String) : ViewerBridgeSource
}

data class ViewerDataUrl(
    val mimeType: String?,
    val bytes: ByteArray,
)

sealed interface ViewerBridgeResult {
    data class Prepared(
        val file: File,
        val displayName: String,
        val mimeType: String,
        val sessionDir: File,
    ) : ViewerBridgeResult

    data class Failed(val reason: String) : ViewerBridgeResult
}

/**
 * The transient half of the Phase 6 Capacitor bridge (ADR-0297). Web doors
 * hand over a signed http(s) URL, a generated data URL or a short text export;
 * bytes live only in an app-private cache session long enough for the native
 * viewer to read them and are removed when that viewer closes. No URL,
 * credential or file name is logged, and no source is handed to an exported
 * activity except through a FileProvider read grant.
 */
object ViewerBridge {
    const val CACHE_DIR = "viewer-bridge"
    const val PLUGIN_NAME = "FileViewer"
    const val MAX_URL_BYTES = ViewerRemote.MAX_REMOTE_BYTES
    const val MAX_DATA_URL_CHARS = 16 * 1024 * 1024
    const val MAX_DATA_BYTES = 8 * 1024 * 1024
    const val MAX_TEXT_BYTES = 2 * 1024 * 1024
    const val MAX_URL_CHARS = 16 * 1024
    private const val MAX_NAME = 200
    private const val MAX_AGE_MS = 24L * 60 * 60 * 1000
    private val SAFE_TOKEN = Regex("[0-9a-f]{32}")

    fun isTrustedOrigin(url: String?): Boolean {
        val parsed = runCatching { URI(url.orEmpty()) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase(Locale.ROOT) ?: return false
        val host = parsed.host?.lowercase(Locale.ROOT) ?: return false
        return when {
            scheme == "https" && (host == "royaraqamia.com" || host.endsWith(".royaraqamia.com")) ->
                true
            (scheme == "https" || scheme == "http") && host == "localhost" -> true
            else -> false
        }
    }

    fun parseSource(type: String?, value: String?): ViewerBridgeSource? {
        val raw = value ?: return null
        return when (type?.trim()?.lowercase(Locale.ROOT)) {
            "url" -> raw.takeIf { it.isNotBlank() && it.length <= MAX_URL_CHARS }
                ?.let(ViewerBridgeSource::Url)
            "data" -> raw.takeIf { it.startsWith("data:", ignoreCase = true) && it.length <= MAX_DATA_URL_CHARS }
                ?.let(ViewerBridgeSource::DataUrl)
            "text" -> raw.takeIf { it.length <= MAX_TEXT_BYTES }
                ?.let(ViewerBridgeSource::Text)
            else -> null
        }
    }

    fun sanitizeFileName(raw: String?, mimeType: String?): String {
        val leaf = raw.orEmpty().trim().substringAfterLast('/').substringAfterLast('\\')
        val cleaned = leaf.filterNot { it.isISOControl() }.trim().take(MAX_NAME)
        val base = cleaned.ifEmpty { "file" }
        if (base == "." || base == "..") return "file.bin"
        if (base.contains('.') || ViewerFormat.isEnvName(base)) return base
        val mime = ViewerRemote.normalizeMime(mimeType) ?: "application/octet-stream"
        return "$base.${ViewerRemote.extensionFor(base, mime)}"
    }

    fun decodeDataUrl(
        value: String,
        maxChars: Int = MAX_DATA_URL_CHARS,
        maxBytes: Int = MAX_DATA_BYTES,
    ): ViewerDataUrl? {
        if (value.length > maxChars) return null
        if (!value.startsWith("data:", ignoreCase = true)) return null
        val comma = value.indexOf(',')
        if (comma < 5) return null
        val metadata = value.substring(5, comma)
        val parts = metadata.split(';')
        val rawMime = parts.firstOrNull()?.trim().orEmpty()
        val mime =
            if (rawMime.contains('/')) ViewerRemote.normalizeMime(rawMime) else null
        val base64 = parts.drop(1).any { it.equals("base64", ignoreCase = true) }
        val payload = value.substring(comma + 1)
        val bytes =
            try {
                if (base64) {
                    Base64.getDecoder().decode(payload)
                } else {
                    percentDecode(payload)
                }
            } catch (_: Exception) {
                return null
            }
        if (bytes.size > maxBytes) return null
        return ViewerDataUrl(mime, bytes)
    }

    /** Pure materialization into a fresh session directory; the plugin wraps it in a FileProvider intent. */
    fun materialize(
        directory: File,
        token: String,
        fileName: String?,
        mimeType: String?,
        sourceType: String?,
        sourceValue: String?,
        byteSize: Long? = null,
    ): ViewerBridgeResult {
        if (!SAFE_TOKEN.matches(token)) return ViewerBridgeResult.Failed("invalid_source")
        val source = parseSource(sourceType, sourceValue)
            ?: return ViewerBridgeResult.Failed("invalid_source")
        val mime = ViewerRemote.normalizeMime(mimeType) ?: "application/octet-stream"
        if (byteSize != null && byteSize > 0L) {
            val exceeded =
                when (source) {
                    is ViewerBridgeSource.Url -> byteSize > MAX_URL_BYTES
                    is ViewerBridgeSource.DataUrl -> byteSize > MAX_DATA_BYTES
                    is ViewerBridgeSource.Text -> byteSize > MAX_TEXT_BYTES
                }
            if (exceeded) return ViewerBridgeResult.Failed("too_large")
        }
        if (!directory.exists() && !directory.mkdirs()) {
            return ViewerBridgeResult.Failed("io")
        }
        val safeName = sanitizeFileName(fileName, mime)
        val target = File(directory, safeName)
        return when (source) {
            is ViewerBridgeSource.Url -> {
                val parsed =
                    when (val result = ViewerRemote.parseDetailed(source.url)) {
                        is ViewerRemote.ParseResult.Invalid ->
                            return ViewerBridgeResult.Failed(
                                if (result.reason == ViewerRemoteError.CREDENTIALS) {
                                    "credentials"
                                } else {
                                    "invalid_url"
                                }
                            )
                        is ViewerRemote.ParseResult.Ok -> result.target
                    }
                val result =
                    ViewerRemote.download(
                        target = parsed.copy(displayName = safeName, mimeHint = mime),
                        directory = directory,
                        token = token,
                        maxBytes = MAX_URL_BYTES,
                    )
                when (result) {
                    is ViewerRemoteResult.Failed ->
                        ViewerBridgeResult.Failed(remoteErrorCode(result.error))
                    is ViewerRemoteResult.Ok -> {
                        val downloaded = result.downloaded
                        val finalFile =
                            if (downloaded.file.absolutePath == target.absolutePath) {
                                downloaded.file
                            } else {
                                if (target.exists()) target.delete()
                                if (downloaded.file.renameTo(target)) {
                                    target
                                } else {
                                    downloaded.file.delete()
                                    return ViewerBridgeResult.Failed("io")
                                }
                            }
                        ViewerBridgeResult.Prepared(
                            file = finalFile,
                            displayName = safeName,
                            mimeType = downloaded.mimeType.ifBlank { mime },
                            sessionDir = directory,
                        )
                    }
                }
            }
            is ViewerBridgeSource.DataUrl -> {
                val decoded = decodeDataUrl(source.value)
                    ?: return ViewerBridgeResult.Failed("invalid_data")
                val finalMime =
                    when {
                        mime != "application/octet-stream" -> mime
                        decoded.mimeType != null -> decoded.mimeType
                        else -> mime
                    }
                writeFile(target, decoded.bytes)
                    ?: return ViewerBridgeResult.Failed("io")
                ViewerBridgeResult.Prepared(target, safeName, finalMime, directory)
            }
            is ViewerBridgeSource.Text -> {
                val bytes = source.value.toByteArray(Charsets.UTF_8)
                if (bytes.size > MAX_TEXT_BYTES) {
                    return ViewerBridgeResult.Failed("too_large")
                }
                writeFile(target, bytes) ?: return ViewerBridgeResult.Failed("io")
                ViewerBridgeResult.Prepared(target, safeName, mime, directory)
            }
        }
    }

    fun prepare(
        context: Context,
        fileName: String?,
        mimeType: String?,
        sourceType: String?,
        sourceValue: String?,
        byteSize: Long? = null,
    ): ViewerBridgeResult {
        cleanupExpired(context.cacheDir)
        val session = createSession(context.cacheDir)
        val result =
            materialize(
                directory = session,
                token = session.name,
                fileName = fileName,
                mimeType = mimeType,
                sourceType = sourceType,
                sourceValue = sourceValue,
                byteSize = byteSize,
            )
        if (result is ViewerBridgeResult.Failed) cleanupSession(session)
        return result
    }

    fun createSession(cacheDir: File): File {
        val root = File(cacheDir, CACHE_DIR)
        if (!root.exists()) root.mkdirs()
        val session = File(root, ViewerApk.newToken())
        if (!session.exists()) session.mkdirs()
        return session
    }

    fun cleanupExpired(
        cacheDir: File,
        maxAgeMs: Long = MAX_AGE_MS,
        now: Long = System.currentTimeMillis(),
    ) {
        val root = File(cacheDir, CACHE_DIR)
        val children = root.listFiles() ?: return
        val cutoff = now - maxAgeMs
        for (child in children) {
            if (!child.isDirectory || !SAFE_TOKEN.matches(child.name)) continue
            val stamp = child.lastModified()
            if (stamp > 0 && stamp < cutoff) runCatching { child.deleteRecursively() }
        }
    }

    fun cleanupAll(cacheDir: File) {
        runCatching { File(cacheDir, CACHE_DIR).deleteRecursively() }
    }

    fun cleanupSession(session: File?) {
        if (session == null) return
        runCatching { if (session.isDirectory) session.deleteRecursively() else session.delete() }
    }

    private fun remoteErrorCode(error: ViewerRemoteError): String =
        when (error) {
            ViewerRemoteError.INVALID -> "invalid_url"
            ViewerRemoteError.CREDENTIALS -> "credentials"
            ViewerRemoteError.NETWORK -> "network"
            ViewerRemoteError.TOO_LARGE -> "too_large"
            ViewerRemoteError.REDIRECT -> "redirect"
            ViewerRemoteError.IO -> "io"
        }

    private fun writeFile(target: File, bytes: ByteArray): File? =
        try {
            FileOutputStream(target).use { output ->
                output.write(bytes)
                output.flush()
            }
            target
        } catch (_: Exception) {
            target.delete()
            null
        }

    private fun percentDecode(input: String): ByteArray {
        val out = ByteArrayOutputStream(input.length)
        var index = 0
        while (index < input.length) {
            val character = input[index]
            if (character == '%' && index + 2 < input.length) {
                val high = hexValue(input[index + 1])
                val low = hexValue(input[index + 2])
                if (high >= 0 && low >= 0) {
                    out.write((high shl 4) or low)
                    index += 3
                    continue
                }
            }
            if (character.code < 0x80) {
                out.write(character.code)
                index += 1
            } else {
                val codePoint = input.codePointAt(index)
                val bytes = String(Character.toChars(codePoint)).toByteArray(Charsets.UTF_8)
                out.write(bytes, 0, bytes.size)
                index += Character.charCount(codePoint)
            }
        }
        return out.toByteArray()
    }

    private fun hexValue(character: Char): Int =
        when (character) {
            in '0'..'9' -> character - '0'
            in 'a'..'f' -> character - 'a' + 10
            in 'A'..'F' -> character - 'A' + 10
            else -> -1
        }
}
