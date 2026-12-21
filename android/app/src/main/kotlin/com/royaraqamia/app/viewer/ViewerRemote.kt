package com.royaraqamia.app.viewer

import android.content.Context
import androidx.annotation.StringRes
import com.royaraqamia.app.R
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.Locale

enum class ViewerRemoteError {
    INVALID,
    CREDENTIALS,
    NETWORK,
    TOO_LARGE,
    REDIRECT,
    IO,
}

data class ViewerRemoteTarget(
    val url: String,
    val host: String,
    val displayName: String,
    val mimeHint: String,
)

data class ViewerRemoteDownloaded(
    val file: File,
    val displayName: String,
    val mimeType: String,
    val host: String,
    val sizeBytes: Long,
    val kind: ViewerKind,
)

sealed interface ViewerRemoteResult {
    data class Ok(val downloaded: ViewerRemoteDownloaded) : ViewerRemoteResult

    data class Failed(val error: ViewerRemoteError) : ViewerRemoteResult
}

@StringRes
fun viewerRemoteErrorLabel(error: ViewerRemoteError): Int =
    when (error) {
        ViewerRemoteError.INVALID -> R.string.viewer_remote_invalid
        ViewerRemoteError.CREDENTIALS -> R.string.viewer_remote_credentials
        ViewerRemoteError.NETWORK -> R.string.viewer_remote_network
        ViewerRemoteError.TOO_LARGE -> R.string.viewer_remote_too_large
        ViewerRemoteError.REDIRECT -> R.string.viewer_remote_redirect
        ViewerRemoteError.IO -> R.string.viewer_remote_failed
    }

/**
 * Explicit http(s) remote-link support (ADR-0297 Phase 5). URLs with embedded
 * credentials are refused, only a visible host and a cleaned display name are
 * carried, redirects are checked manually so file/content locations cannot be
 * followed, and the download is bounded before any viewer sees it.
 */
object ViewerRemote {
    const val MAX_REMOTE_BYTES = 256L * 1024 * 1024
    const val CONNECT_TIMEOUT_MS = 15_000
    const val READ_TIMEOUT_MS = 30_000
    const val MAX_REDIRECTS = 3
    private const val USER_AGENT = "RoyaraqamiaViewer/1"

    sealed interface ParseResult {
        data class Ok(val target: ViewerRemoteTarget) : ParseResult

        data class Invalid(val reason: ViewerRemoteError) : ParseResult
    }

    fun parse(raw: String): ViewerRemoteTarget? =
        (parseDetailed(raw) as? ParseResult.Ok)?.target

    fun parseDetailed(raw: String): ParseResult {
        val value = raw.trim()
        if (value.isEmpty() || value.length > 16384) {
            return ParseResult.Invalid(ViewerRemoteError.INVALID)
        }
        if (value.any { it.isISOControl() || it.isWhitespace() }) {
            return ParseResult.Invalid(ViewerRemoteError.INVALID)
        }
        val uri = runCatching { URI(value) }.getOrNull()
            ?: return ParseResult.Invalid(ViewerRemoteError.INVALID)
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            return ParseResult.Invalid(ViewerRemoteError.INVALID)
        }
        if (uri.rawUserInfo != null || uri.userInfo != null) {
            return ParseResult.Invalid(ViewerRemoteError.CREDENTIALS)
        }
        val host = uri.host?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (host.isEmpty() || host.any { it.isISOControl() || it == '@' || it == '/' || it == '\\' }) {
            return ParseResult.Invalid(ViewerRemoteError.INVALID)
        }
        val name = displayNameFrom(uri)
        val normalized = uri.toASCIIString()
        return ParseResult.Ok(
            ViewerRemoteTarget(
                url = normalized,
                host = host,
                displayName = name,
                mimeHint = mimeForName(name),
            )
        )
    }

    fun resolveRedirect(currentUrl: String, location: String?): ViewerRemoteTarget? {
        if (location.isNullOrBlank()) return null
        val base = runCatching { URI(currentUrl) }.getOrNull() ?: return null
        val resolved = runCatching { base.resolve(location.trim()) }.getOrNull() ?: return null
        val from = parse(currentUrl) ?: return null
        val fromScheme = runCatching { URI(from.url).scheme?.lowercase(Locale.ROOT) }.getOrNull()
        val to = ((parseDetailed(resolved.toASCIIString()) as? ParseResult.Ok)?.target) ?: return null
        val toScheme = runCatching { URI(to.url).scheme?.lowercase(Locale.ROOT) }.getOrNull()
        if (fromScheme == "https" && toScheme == "http") return null
        return to
    }

    fun displayNameFrom(uri: URI): String {
        val path = uri.path.orEmpty()
        val rawLeaf = path.trimEnd('/').substringAfterLast('/')
        val decoded = runCatching { java.net.URLDecoder.decode(rawLeaf, "UTF-8") }.getOrDefault(rawLeaf)
        val cleaned =
            decoded
                .filterNot { it.isISOControl() || it == '/' || it == '\\' }
                .trim()
                .take(200)
        return cleaned.ifEmpty { "download" }
    }

    fun mimeForName(name: String): String =
        when (ViewerFormat.extensionOf(name)) {
            "html", "htm" -> "text/html"
            "svg" -> "image/svg+xml"
            "md", "markdown" -> "text/markdown"
            "pdf" -> "application/pdf"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            "ods" -> "application/vnd.oasis.opendocument.spreadsheet"
            "apk" -> "application/vnd.android.package-archive"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "bmp" -> "image/bmp"
            "avif" -> "image/avif"
            "heic" -> "image/heic"
            "heif" -> "image/heif"
            "tif", "tiff" -> "image/tiff"
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "wav" -> "audio/wav"
            "ogg", "oga" -> "audio/ogg"
            "opus" -> "audio/opus"
            "flac" -> "audio/flac"
            "aac" -> "audio/aac"
            "amr" -> "audio/amr"
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            "mov" -> "video/quicktime"
            "avi" -> "video/x-msvideo"
            "3gp" -> "video/3gpp"
            "3g2" -> "video/3gpp2"
            "ogv" -> "video/ogg"
            "json" -> "application/json"
            "txt", "log", "env", "csv", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "sql",
            "css", "scss", "xml", "yml", "yaml", "sh", "bash", "go", "rs", "java", "kt", "kts",
            "rb", "php", "c", "cc", "cpp", "h", "hpp", "cs", "swift", "vue", "svelte", "diff",
            "patch", "ini", "conf", "properties", "toml" -> "text/plain"
            else -> "application/octet-stream"
        }

    fun normalizeMime(raw: String?): String? {
        val value = raw?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (value.isEmpty()) return null
        val valid = value.matches(Regex("^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$"))
        return if (valid) value else null
    }

    fun extensionFor(name: String, mimeType: String): String {
        if (ViewerFormat.isEnvName(name)) return "env"
        val fromName = ViewerFormat.extensionOf(name).lowercase(Locale.ROOT)
        if (fromName.matches(Regex("[a-z0-9]{1,12}"))) return fromName
        return when (mimeType) {
            "text/html" -> "html"
            "image/svg+xml" -> "svg"
            "text/markdown" -> "md"
            "application/pdf" -> "pdf"
            "text/plain" -> "txt"
            "application/json" -> "json"
            "image/png" -> "png"
            "image/jpeg" -> "jpg"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            "audio/mpeg" -> "mp3"
            "audio/mp4" -> "m4a"
            "audio/wav" -> "wav"
            "audio/ogg" -> "ogg"
            "video/mp4" -> "mp4"
            "video/webm" -> "webm"
            "application/vnd.android.package-archive" -> "apk"
            else -> "bin"
        }
    }

    fun download(
        target: ViewerRemoteTarget,
        directory: File,
        token: String,
        maxBytes: Long = MAX_REMOTE_BYTES,
    ): ViewerRemoteResult {
        if (!token.matches(Regex("[0-9a-f]{32}"))) {
            return ViewerRemoteResult.Failed(ViewerRemoteError.INVALID)
        }
        if (!directory.exists() && !directory.mkdirs()) {
            return ViewerRemoteResult.Failed(ViewerRemoteError.IO)
        }
        var current = target
        val temp = File(directory, "$token.part")
        var destination: File? = null
        var redirects = 0
        try {
            while (true) {
                val connection =
                    runCatching {
                        URI(current.url).toURL().openConnection() as HttpURLConnection
                    }.getOrNull() ?: return ViewerRemoteResult.Failed(ViewerRemoteError.NETWORK)
                try {
                    connection.connectTimeout = CONNECT_TIMEOUT_MS
                    connection.readTimeout = READ_TIMEOUT_MS
                    connection.instanceFollowRedirects = false
                    connection.useCaches = false
                    connection.requestMethod = "GET"
                    connection.setRequestProperty("Accept-Encoding", "identity")
                    connection.setRequestProperty("User-Agent", USER_AGENT)
                    val code = connection.responseCode
                    if (code in 300..399 && code != 304) {
                        if (redirects >= MAX_REDIRECTS) {
                            return ViewerRemoteResult.Failed(ViewerRemoteError.REDIRECT)
                        }
                        val next = resolveRedirect(current.url, connection.getHeaderField("Location"))
                            ?: return ViewerRemoteResult.Failed(ViewerRemoteError.REDIRECT)
                        current = next
                        redirects += 1
                        continue
                    }
                    if (code !in 200..299) {
                        return ViewerRemoteResult.Failed(ViewerRemoteError.NETWORK)
                    }
                    val contentLength = runCatching { connection.contentLengthLong }.getOrDefault(-1L)
                    if (contentLength > maxBytes) {
                        return ViewerRemoteResult.Failed(ViewerRemoteError.TOO_LARGE)
                    }
                    val headerMime = normalizeMime(connection.contentType)
                    val mime =
                        when {
                            headerMime == null || headerMime == "application/octet-stream" ->
                                current.mimeHint
                            else -> headerMime
                        }
                    val stream = connection.inputStream
                    stream.use { input ->
                        val size = copyBounded(input, temp, maxBytes)
                            ?: return ViewerRemoteResult.Failed(ViewerRemoteError.TOO_LARGE)
                        val extension = extensionFor(current.displayName, mime)
                        destination = File(directory, "$token.$extension")
                        if (!temp.renameTo(destination!!)) {
                            temp.copyTo(destination!!, overwrite = true)
                            temp.delete()
                        }
                        val headerBytes =
                            destination!!.inputStream().use { readHeader(it, ViewerFormat.HEADER_BYTES) }
                        val kind = ViewerFormat.classify(current.displayName, mime, headerBytes)
                        return ViewerRemoteResult.Ok(
                            ViewerRemoteDownloaded(
                                file = destination!!,
                                displayName = current.displayName,
                                mimeType = mime,
                                host = current.host,
                                sizeBytes = size,
                                kind = kind,
                            )
                        )
                    }
                } catch (_: IOException) {
                    return ViewerRemoteResult.Failed(ViewerRemoteError.NETWORK)
                } catch (_: SecurityException) {
                    return ViewerRemoteResult.Failed(ViewerRemoteError.NETWORK)
                } finally {
                    connection.disconnect()
                }
            }
        } catch (_: Exception) {
            destination?.delete()
            return ViewerRemoteResult.Failed(ViewerRemoteError.IO)
        } finally {
            temp.delete()
        }
    }

    /** Copies at most `maxBytes`, returning null (and removing the target) on overflow. */
    fun copyBounded(input: InputStream, target: File, maxBytes: Long): Long? {
        val parent = target.parentFile
        if (parent != null && !parent.exists() && !parent.mkdirs()) return null
        return try {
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
                            return null
                        }
                        continue
                    }
                    idle = 0
                    if (total > maxBytes - count) {
                        output.close()
                        target.delete()
                        return null
                    }
                    total += count
                    output.write(buffer, 0, count)
                }
                output.flush()
            }
            total
        } catch (_: Exception) {
            target.delete()
            null
        }
    }

    private fun readHeader(input: InputStream, limit: Int): ByteArray {
        val out = ByteArray(limit)
        var read = 0
        while (read < limit) {
            val count = input.read(out, read, limit - read)
            if (count <= 0) break
            read += count
        }
        return if (read == limit) out else out.copyOf(read)
    }
}

/** Temporary remote download sessions under `cacheDir/viewer-remote`. */
object ViewerRemoteCache {
    const val SESSION_DIR = "viewer-remote"
    private const val MAX_AGE_MS = 24L * 60 * 60 * 1000

    fun createSession(cacheDir: File): File {
        val root = File(cacheDir, SESSION_DIR)
        if (!root.exists()) root.mkdirs()
        val session = File(root, ViewerApk.newToken())
        if (!session.exists()) session.mkdirs()
        return session
    }

    fun cleanupSession(session: File?) {
        if (session == null) return
        runCatching {
            if (session.isDirectory) session.deleteRecursively() else session.delete()
        }
    }

    fun cleanupExpired(
        cacheDir: File,
        maxAgeMs: Long = MAX_AGE_MS,
        now: Long = System.currentTimeMillis(),
    ) {
        val root = File(cacheDir, SESSION_DIR)
        val children = root.listFiles() ?: return
        val cutoff = now - maxAgeMs
        for (child in children) {
            if (!child.isDirectory || !ViewerApk.isSafeToken(child.name)) continue
            val stamp = child.lastModified()
            if (stamp > 0 && stamp < cutoff) runCatching { child.deleteRecursively() }
        }
    }
}
