package com.royaraqamia.app.fileviewer

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.util.Locale
import java.util.UUID

enum class DocumentMode {
    HTML,
    SVG,
    MARKDOWN,
    OFFICE,
    PDF,
}

data class DocumentSchemeColors(
    val primary: Int,
    val onPrimary: Int,
    val primaryContainer: Int,
    val onPrimaryContainer: Int,
    val background: Int,
    val onBackground: Int,
    val surface: Int,
    val onSurface: Int,
    val surfaceVariant: Int,
    val onSurfaceVariant: Int,
    val error: Int,
    val onError: Int,
    val outline: Int,
) {
    fun toIntArray(): IntArray =
        intArrayOf(
            primary,
            onPrimary,
            primaryContainer,
            onPrimaryContainer,
            background,
            onBackground,
            surface,
            onSurface,
            surfaceVariant,
            onSurfaceVariant,
            error,
            onError,
            outline,
        )

    companion object {
        fun fromIntArray(values: IntArray?): DocumentSchemeColors? {
            if (values == null || values.size != 13) return null
            return DocumentSchemeColors(
                primary = values[0],
                onPrimary = values[1],
                primaryContainer = values[2],
                onPrimaryContainer = values[3],
                background = values[4],
                onBackground = values[5],
                surface = values[6],
                onSurface = values[7],
                surfaceVariant = values[8],
                onSurfaceVariant = values[9],
                error = values[10],
                onError = values[11],
                outline = values[12],
            )
        }
    }
}

data class DocumentRequest(
    val uri: String,
    val displayName: String,
    val mimeType: String,
    val mode: DocumentMode,
    val darkTheme: Boolean,
    val english: Boolean,
    val colors: DocumentSchemeColors,
    val token: String,
)

/**
 * The validated request between FileViewerActivity and the unexported
 * DocumentViewerActivity. It carries only normalised metadata, never the
 * original incoming Intent, and rejects anything that is not a granted
 * `content://` document.
 */
object DocumentViewerContract {
    const val HOST = "viewer.royaraqamia.invalid"
    const val ORIGIN = "https://$HOST"
    const val ASSET_ROOT = "document"

    const val EXTRA_URI = "com.royaraqamia.app.fileviewer.URI"
    const val EXTRA_NAME = "com.royaraqamia.app.fileviewer.NAME"
    const val EXTRA_MIME = "com.royaraqamia.app.fileviewer.MIME"
    const val EXTRA_KIND = "com.royaraqamia.app.fileviewer.KIND"
    const val EXTRA_DARK = "com.royaraqamia.app.fileviewer.DARK"
    const val EXTRA_ENGLISH = "com.royaraqamia.app.fileviewer.ENGLISH"
    const val EXTRA_COLORS = "com.royaraqamia.app.fileviewer.COLORS"

    private const val MAX_NAME = 255
    private const val MAX_MIME = 127

    fun intent(
        context: Context,
        uri: String,
        displayName: String,
        mimeType: String,
        kind: String,
        darkTheme: Boolean,
        english: Boolean,
        colors: DocumentSchemeColors,
    ): Intent =
        Intent(context, DocumentViewerActivity::class.java)
            .putExtra(EXTRA_URI, uri)
            .putExtra(EXTRA_NAME, displayName)
            .putExtra(EXTRA_MIME, mimeType)
            .putExtra(EXTRA_KIND, kind)
            .putExtra(EXTRA_DARK, darkTheme)
            .putExtra(EXTRA_ENGLISH, english)
            .putExtra(EXTRA_COLORS, colors.toIntArray())

    fun readRequest(
        intent: Intent?,
        token: String = UUID.randomUUID().toString().replace("-", ""),
    ): DocumentRequest? {
        if (intent == null) return null
        val rawUri = intent.getStringExtra(EXTRA_URI)?.trim().orEmpty()
        if (!isContentUri(rawUri)) return null
        val kind = intent.getStringExtra(EXTRA_KIND)?.trim()?.uppercase(Locale.US).orEmpty()
        if (kind != "DOCUMENT" && kind != "OFFICE" && kind != "PDF") return null
        val colors = DocumentSchemeColors.fromIntArray(intent.getIntArrayExtra(EXTRA_COLORS)) ?: return null
        val name = sanitizeDisplayName(intent.getStringExtra(EXTRA_NAME))
        val mime = normalizeMime(intent.getStringExtra(EXTRA_MIME))
        val mode = modeFor(name, mime, kind) ?: return null
        if (token.isBlank() || !token.all { it.isLetterOrDigit() }) return null
        return DocumentRequest(
            uri = rawUri,
            displayName = name,
            mimeType = mime,
            mode = mode,
            darkTheme = intent.getBooleanExtra(EXTRA_DARK, false),
            english = intent.getBooleanExtra(EXTRA_ENGLISH, false),
            colors = colors,
            token = token,
        )
    }

    fun isContentUri(value: String): Boolean {
        if (!value.startsWith("content://", ignoreCase = true)) return false
        if (value.any { it.isISOControl() || it.isWhitespace() }) return false
        val rest = value.substring("content://".length)
        val authorityEnd =
            rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
                .let { if (it < 0) rest.length else it }
        return authorityEnd > 0
    }

    fun normalizeMime(mimeType: String?): String =
        mimeType?.trim()?.substringBefore(';')?.trim()?.lowercase(Locale.US).orEmpty().take(MAX_MIME)

    fun sanitizeDisplayName(raw: String?): String {
        val leaf =
            raw.orEmpty().trim()
                .substringAfterLast('/')
                .substringAfterLast('\\')
                .filterNot { it.isISOControl() }
                .trim()
                .take(MAX_NAME)
        return leaf.ifEmpty { "document" }
    }

    fun modeFor(displayName: String, mimeType: String, kind: String): DocumentMode? {
        if (kind == "OFFICE") return DocumentMode.OFFICE
        val mime = normalizeMime(mimeType)
        val extension =
            displayName.substringAfterLast('.', "").lowercase(Locale.US)
        return when {
            kind == "PDF" || extension == "pdf" || mime == "application/pdf" -> DocumentMode.PDF
            extension == "md" || extension == "markdown" || mime == "text/markdown" -> DocumentMode.MARKDOWN
            extension == "svg" || mime == "image/svg+xml" -> DocumentMode.SVG
            extension in OFFICE_EXTENSIONS || mime in OFFICE_MIMES -> DocumentMode.OFFICE
            extension == "html" || extension == "htm" || mime == "text/html" -> DocumentMode.HTML
            kind == "DOCUMENT" -> DocumentMode.HTML
            else -> null
        }
    }

    fun bootstrapUrl(
        request: DocumentRequest,
        webMode: Boolean = false,
    ): String {
        val base = "$ORIGIN/${request.token}"
        return when (request.mode) {
            DocumentMode.HTML, DocumentMode.SVG -> {
                val query = if (webMode) "?web=1" else ""
                "$base/raw/document$query"
            }
            DocumentMode.MARKDOWN, DocumentMode.OFFICE, DocumentMode.PDF -> {
                val query =
                    "mode=${request.mode.name.lowercase(Locale.US)}" +
                        "&lang=${if (request.english) "en" else "ar"}" +
                        "&theme=${if (request.darkTheme) "dark" else "light"}" +
                        "&mime=${Uri.encode(request.mimeType)}" +
                        "&ext=${Uri.encode(request.displayName.substringAfterLast('.', "").lowercase(Locale.US))}"
                "$base/app/index.html?$query"
            }
        }
    }

    private val OFFICE_EXTENSIONS = setOf("docx", "xlsx", "pptx", "ods")
    private val OFFICE_MIMES =
        setOf(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/vnd.oasis.opendocument.spreadsheet",
        )
}

sealed interface DocumentRange {
    data object Full : DocumentRange

    data class Partial(val start: Long, val end: Long) : DocumentRange {
        val length: Long get() = end - start + 1L
    }

    data object Unsatisfiable : DocumentRange
}

/** Pure HTTP, CSP, MIME and URL rules the streamer and tests share. */
object DocumentSecurity {
    const val MAX_DOCUMENT_BYTES = 16 * 1024 * 1024
    const val MAX_PDF_BYTES = 32 * 1024 * 1024
    const val MIN_WEBVIEW_MAJOR = 111

    fun maxDocumentBytes(mode: DocumentMode): Long =
        if (mode == DocumentMode.PDF) MAX_PDF_BYTES.toLong() else MAX_DOCUMENT_BYTES.toLong()

    const val CSP_SAFE_DOCUMENT =
        "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
            "font-src 'self' data:; media-src 'self' data:; base-uri 'none'; form-action 'none'; " +
            "frame-src 'none'; object-src 'none'"
    const val CSP_RENDERER =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
            "media-src 'self' data: blob:; worker-src 'self'; base-uri 'none'; form-action 'none'; " +
            "frame-src 'none'; object-src 'none'"
    const val CSP_WEB =
        "default-src 'self' https: http: data: blob:; script-src 'self' https: http: " +
            "'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' https: http: " +
            "'unsafe-inline'; img-src 'self' https: http: data: blob:; " +
            "font-src 'self' https: http: data:; media-src 'self' https: http: data: blob:; " +
            "connect-src 'self' https: http:; base-uri 'none'; form-action 'none'; frame-src 'none'"

    fun parseRange(header: String?, total: Long): DocumentRange {
        if (header.isNullOrBlank()) return DocumentRange.Full
        if (total <= 0L) return DocumentRange.Unsatisfiable
        val value = header.trim()
        if (!value.startsWith("bytes=", ignoreCase = true)) return DocumentRange.Full
        val spec = value.substring("bytes=".length).trim()
        if (spec.isEmpty() || spec.contains(',')) return DocumentRange.Full
        val dash = spec.indexOf('-')
        if (dash < 0) return DocumentRange.Full
        val left = spec.substring(0, dash).trim()
        val right = spec.substring(dash + 1).trim()
        return when {
            left.isEmpty() && right.isEmpty() -> DocumentRange.Full
            left.isEmpty() -> {
                val suffix = right.toLongOrNull() ?: return DocumentRange.Full
                if (suffix <= 0L) return DocumentRange.Unsatisfiable
                val start = (total - suffix).coerceAtLeast(0L)
                DocumentRange.Partial(start, total - 1L)
            }
            else -> {
                val start = left.toLongOrNull() ?: return DocumentRange.Full
                if (start < 0L || start >= total) return DocumentRange.Unsatisfiable
                val end =
                    if (right.isEmpty()) total - 1L
                    else {
                        val parsed = right.toLongOrNull() ?: return DocumentRange.Full
                        if (parsed < start) return DocumentRange.Unsatisfiable
                        parsed.coerceAtMost(total - 1L)
                    }
                DocumentRange.Partial(start, end)
            }
        }
    }

    fun contentRange(range: DocumentRange.Partial, total: Long): String =
        "bytes ${range.start}-${range.end}/$total"

    fun isViewerUrl(url: String, token: String): Boolean {
        val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        return parsed.scheme == "https" &&
            parsed.host == DocumentViewerContract.HOST &&
            parsed.pathSegments.firstOrNull() == token
    }

    fun isExternalWebLink(url: String): Boolean {
        val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        return parsed.scheme.equals("http", true) || parsed.scheme.equals("https", true)
    }

    fun hostOf(url: String): String? =
        runCatching {
            Uri.parse(url).host?.takeIf { it.isNotBlank() && !it.contains('@') }
        }.getOrNull()

    fun assetPathFor(urlPath: String, token: String): String? {
        val prefix = "/$token/app/"
        if (!urlPath.startsWith(prefix)) return null
        val relative = urlPath.removePrefix(prefix)
        return safeRelativePath(relative)
    }

    fun rawRelativePath(urlPath: String, token: String): String? {
        val prefix = "/$token/raw/"
        if (!urlPath.startsWith(prefix)) return null
        val relative = urlPath.removePrefix(prefix)
        return safeRelativePath(relative)
    }

    fun safeRelativePath(path: String): String? {
        if (path.isBlank()) return null
        val segments = path.split('/')
        if (segments.any { it.isEmpty() || it == "." || it == ".." || it.contains('\\') }) return null
        return segments.joinToString("/")
    }

    fun mimeForAsset(path: String): String =
        when (path.substringAfterLast('.', "").lowercase(Locale.US)) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "text/javascript"
            "css" -> "text/css"
            "svg" -> "image/svg+xml"
            "json" -> "application/json"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "wasm" -> "application/wasm"
            else -> "application/octet-stream"
        }

    fun cleanMime(mime: String?): String {
        val value = mime?.trim()?.lowercase(Locale.US).orEmpty()
        val valid = value.matches(Regex("^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$"))
        return if (valid) value else "application/octet-stream"
    }

    fun webViewMajor(versionName: String?): Int? =
        versionName?.trim()?.substringBefore('.')?.toIntOrNull()

    fun webViewSupported(versionName: String?): Boolean =
        (webViewMajor(versionName) ?: 0) >= MIN_WEBVIEW_MAJOR
}
