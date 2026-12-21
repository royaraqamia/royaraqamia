package com.royaraqamia.app.viewer

import androidx.annotation.StringRes
import com.royaraqamia.app.R

/** The file classes the device viewer knows. Phase 2 renders images through PDF. */
enum class ViewerKind {
    IMAGE,
    TEXT,
    ENV,
    PDF,
    AUDIO,
    VIDEO,
    DOCUMENT,
    OFFICE,
    APK,
    UNKNOWN;

    val renderedInPhaseOne: Boolean
        get() = this == IMAGE || this == TEXT || this == ENV

    val renderedNatively: Boolean
        get() = renderedInPhaseOne || this == PDF || this == AUDIO || this == VIDEO
}

/**
 * One classifier for the viewer (ADR-0297). Extension, MIME hint and the first
 * bytes of the file decide together; a sender's MIME claim never sends bytes to
 * a renderer on its own. The table is pure so it runs on the JVM.
 */
object ViewerFormat {
    const val MAX_FILES = 50
    const val HEADER_BYTES = 64

    private val IMAGE_EXTENSIONS =
        setOf("png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "heic", "heif", "tif", "tiff")

    private val DOCUMENT_EXTENSIONS = setOf("html", "htm", "md", "markdown", "svg")

    private val TEXT_EXTENSIONS =
        setOf(
            "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "jsonc", "csv", "py", "sql", "css",
            "scss", "xml", "yml", "yaml", "sh", "bash", "go", "rs", "java", "kt", "kts", "rb",
            "php", "c", "cc", "cpp", "h", "hpp", "cs", "swift", "vue", "svelte", "diff", "patch",
            "txt", "log", "ini", "conf", "properties", "toml",
        )

    private val IMAGE_MIME =
        setOf(
            "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp",
            "image/heic", "image/heif", "image/tiff", "image/x-icon",
        )

    private val AUDIO_EXTENSIONS =
        setOf("wav", "mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "amr", "weba")

    private val VIDEO_EXTENSIONS =
        setOf("mp4", "m4v", "webm", "ogv", "mkv", "mov", "avi", "3gp", "3g2")

    private val OFFICE_EXTENSIONS = setOf("docx", "xlsx", "pptx", "ods")

    private val TEXT_MIME =
        setOf(
            "application/json",
            "application/xml",
            "application/javascript",
            "application/x-javascript",
            "application/x-yaml",
            "application/yaml",
            "application/toml",
            "application/x-sh",
        )

    private val AVIF_BRANDS = setOf("avif", "avis")
    private val HEIF_BRANDS = setOf("heic", "heix", "hevc", "hevx", "mif1", "msf1")

    fun classify(fileName: String, mimeType: String?, header: ByteArray? = null): ViewerKind {
        val extension = extensionOf(fileName)
        val mime = normalizedMime(mimeType)

        sniff(header)?.let { return it }

        val binary = header != null && looksBinary(header)

        if (isEnvName(fileName) || extension == "env") {
            return if (binary) ViewerKind.UNKNOWN else ViewerKind.ENV
        }

        if (extension in DOCUMENT_EXTENSIONS || mime == "text/html" || mime == "image/svg+xml" ||
            mime == "text/markdown"
        ) {
            return ViewerKind.DOCUMENT
        }

        if (mime == "application/pdf" || extension == "pdf") return ViewerKind.PDF

        if (extension in OFFICE_EXTENSIONS || isOfficeMime(mime)) return ViewerKind.OFFICE

        if (mime == "application/vnd.android.package-archive" || extension == "apk") {
            return ViewerKind.APK
        }

        if (extension in AUDIO_EXTENSIONS || mime.startsWith("audio/")) return ViewerKind.AUDIO
        if (extension in VIDEO_EXTENSIONS || mime.startsWith("video/")) return ViewerKind.VIDEO

        // A real header that is not a supported image or media container must
        // not be handed to a text renderer, even if the name or MIME claims text.
        if (binary) return ViewerKind.UNKNOWN

        if (header == null) {
            if (mime in IMAGE_MIME || extension in IMAGE_EXTENSIONS) return ViewerKind.IMAGE
        }

        if (extension in TEXT_EXTENSIONS || mime.startsWith("text/") || mime in TEXT_MIME) {
            return ViewerKind.TEXT
        }

        return ViewerKind.UNKNOWN
    }

    /** The exact magic each native image path accepts; anything else is fallback. */
    private fun sniff(header: ByteArray?): ViewerKind? {
        if (header == null || header.isEmpty()) return null
        if (startsWith(header, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return ViewerKind.IMAGE
        if (startsWith(header, 0xFF, 0xD8, 0xFF)) return ViewerKind.IMAGE
        if (ascii(header, 0, 6).let { it == "GIF87a" || it == "GIF89a" }) return ViewerKind.IMAGE
        if (ascii(header, 0, 4) == "RIFF" && ascii(header, 8, 4) == "WEBP") return ViewerKind.IMAGE
        if (ascii(header, 0, 2) == "BM") return ViewerKind.IMAGE
        if (startsWith(header, 0x49, 0x49, 0x2A, 0x00) || startsWith(header, 0x4D, 0x4D, 0x00, 0x2A)) {
            return ViewerKind.IMAGE
        }
        if (ascii(header, 4, 4) == "ftyp") {
            val brand = ascii(header, 8, 4).lowercase()
            if (brand in AVIF_BRANDS || brand in HEIF_BRANDS) return ViewerKind.IMAGE
        }
        if (ascii(header, 0, 5) == "%PDF-") return ViewerKind.PDF
        return null
    }

    fun extensionOf(fileName: String): String {
        val leaf = fileName.substringAfterLast('/').substringAfterLast('\\')
        val dot = leaf.lastIndexOf('.')
        return if (dot > 0 && dot < leaf.length - 1) leaf.substring(dot + 1).lowercase() else ""
    }

    fun isEnvName(fileName: String): Boolean {
        val leaf = fileName.substringAfterLast('/').substringAfterLast('\\').lowercase()
        return leaf == ".env" || leaf.startsWith(".env.") || leaf == "env"
    }

    fun looksBinary(header: ByteArray): Boolean {
        val limit = minOf(header.size, 4096)
        for (i in 0 until limit) {
            val value = header[i].toInt() and 0xFF
            val allowedWhitespace = value == 0x09 || value == 0x0A || value == 0x0C || value == 0x0D
            if (value < 0x20 && !allowedWhitespace) return true
            if (value == 0x7F) return true
        }
        return false
    }

    private fun isOfficeMime(mime: String): Boolean =
        mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
            mime == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
            mime == "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
            mime == "application/vnd.oasis.opendocument.spreadsheet"

    private fun normalizedMime(mimeType: String?): String =
        mimeType?.trim()?.lowercase()?.substringBefore(';')?.trim().orEmpty()

    private fun ascii(bytes: ByteArray, offset: Int, length: Int): String {
        if (offset < 0 || length <= 0 || offset + length > bytes.size) return ""
        return String(bytes, offset, length, Charsets.US_ASCII)
    }

    private fun startsWith(bytes: ByteArray, vararg prefix: Int): Boolean {
        if (bytes.size < prefix.size) return false
        for (i in prefix.indices) {
            if (bytes[i] != prefix[i].toByte()) return false
        }
        return true
    }
}

@StringRes
fun viewerKindLabelRes(kind: ViewerKind): Int =
    when (kind) {
        ViewerKind.IMAGE -> R.string.viewer_kind_image
        ViewerKind.TEXT -> R.string.viewer_kind_text
        ViewerKind.ENV -> R.string.viewer_kind_env
        ViewerKind.PDF -> R.string.viewer_kind_pdf
        ViewerKind.AUDIO -> R.string.viewer_kind_audio
        ViewerKind.VIDEO -> R.string.viewer_kind_video
        ViewerKind.DOCUMENT -> R.string.viewer_kind_document
        ViewerKind.OFFICE -> R.string.viewer_kind_office
        ViewerKind.APK -> R.string.viewer_kind_apk
        ViewerKind.UNKNOWN -> R.string.viewer_kind_unknown
    }
