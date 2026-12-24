package com.royaraqamia.app.fileviewer

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.util.Locale

/**
 * Serves the isolated WebView only the bounded documents and assets of one
 * session token (ADR-0297 Phase 3). No file://, content://, app asset or
 * remote request is forwarded by the safe mode; network requests are allowed
 * only after the per-file Web-page opt-in.
 */
class DocumentStreamer(
    private val context: Context,
    private val request: DocumentRequest,
    @Volatile var webMode: Boolean = false,
) {
    private val resolver = context.contentResolver
    private val assetRoot = DocumentViewerContract.ASSET_ROOT

    val token: String get() = request.token

    fun intercept(
        url: String,
        method: String,
        requestHeaders: Map<String, String>,
    ): WebResourceResponse? {
        val methodName = method.uppercase(Locale.US)
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return notFound()
        val secureVirtual = uri.scheme == "https" && uri.host == DocumentViewerContract.HOST
        if (!secureVirtual) {
            if (allowNetwork() && (uri.scheme == "http" || uri.scheme == "https")) return null
            return forbidden()
        }
        if (uri.pathSegments.firstOrNull() != request.token) return forbidden()
        if (methodName != "GET" && methodName != "HEAD") return methodNotAllowed()
        val path = uri.path.orEmpty()
        val prefix = "/${request.token}/"
        if (!path.startsWith(prefix)) return notFound()
        val rest = path.removePrefix(prefix)
        return try {
            when {
                rest.startsWith("app/") -> serveAsset(rest.removePrefix("app/"), requestHeaders, methodName == "HEAD")
                rest == "raw/document" -> {
                    val documentUri = runCatching { Uri.parse(request.uri) }.getOrNull()
                        ?: return notFound()
                    serveDocument(requestHeaders, methodName == "HEAD", documentUri)
                }
                rest.startsWith("raw/") -> {
                    val relative = DocumentSecurity.safeRelativePath(rest.removePrefix("raw/"))
                        ?: return notFound()
                    val sibling = siblingUri(relative) ?: return notFound()
                    serveDocument(
                        requestHeaders = requestHeaders,
                        headOnly = methodName == "HEAD",
                        uri = sibling,
                        sibling = sibling,
                        relative = relative,
                    )
                }
                else -> notFound()
            }
        } catch (_: SecurityException) {
            forbidden()
        } catch (_: FileNotFoundException) {
            notFound()
        } catch (_: IOException) {
            serverError()
        } catch (_: Exception) {
            serverError()
        }
    }

    private fun allowNetwork(): Boolean =
        webMode && (request.mode == DocumentMode.HTML || request.mode == DocumentMode.SVG)

    private fun serveAsset(
        relativePath: String,
        requestHeaders: Map<String, String>,
        headOnly: Boolean,
    ): WebResourceResponse {
        val relative = DocumentSecurity.safeRelativePath(relativePath) ?: return notFound()
        val bytes =
            try {
                context.assets.open("$assetRoot/$relative").use { readBounded(it, MAX_ASSET_BYTES + 1) }
            } catch (_: FileNotFoundException) {
                return notFound()
            }
        if (bytes.size > MAX_ASSET_BYTES) return tooLarge()
        val mime = DocumentSecurity.mimeForAsset(relative)
        val encoding = if (isTextMime(mime)) "utf-8" else null
        val csp = if (relative.endsWith(".html", ignoreCase = true)) DocumentSecurity.CSP_RENDERER else null
        return byteRangeResponse(
            bytes = bytes,
            mime = mime,
            encoding = encoding,
            rangeHeader = findRange(requestHeaders),
            headOnly = headOnly,
            csp = csp,
            cacheControl = "no-store",
        )
    }

    private fun serveDocument(
        requestHeaders: Map<String, String>,
        headOnly: Boolean,
        uri: Uri,
        sibling: Uri? = null,
        relative: String? = null,
    ): WebResourceResponse {
        val mime =
            if (sibling == null) {
                when (request.mode) {
                    DocumentMode.HTML -> "text/html"
                    DocumentMode.SVG -> "image/svg+xml"
                    DocumentMode.MARKDOWN -> "text/plain"
                    DocumentMode.OFFICE -> "application/octet-stream"
                    DocumentMode.PDF -> "application/pdf"
                }
            } else {
                val byExtension = DocumentSecurity.mimeForAsset(relative.orEmpty())
                if (byExtension != "application/octet-stream") {
                    byExtension
                } else {
                    runCatching { DocumentSecurity.cleanMime(resolver.getType(uri)) }
                        .getOrDefault("application/octet-stream")
                }
            }
        val encoding = if (isTextMime(mime)) "utf-8" else null
        val csp =
            if (sibling == null) {
                when (request.mode) {
                    DocumentMode.HTML, DocumentMode.SVG ->
                        if (allowNetwork() && webMode) DocumentSecurity.CSP_WEB
                        else DocumentSecurity.CSP_SAFE_DOCUMENT
                    DocumentMode.PDF -> DocumentSecurity.CSP_RENDERER
                    else -> if (uri.path.orEmpty().endsWith("/raw/document")) {
                        DocumentSecurity.CSP_RENDERER
                    } else null
                }
            } else {
                null
            }
        val limit = DocumentSecurity.maxDocumentBytes(request.mode)
        val size = querySize(uri)
        if (size != null && size > limit) return tooLarge()
        val rangeHeader = findRange(requestHeaders)
        if (size == null) {
            val bytes =
                resolver.openInputStream(uri)?.use { readBounded(it, (limit + 1).toInt()) }
                    ?: return notFound()
            if (bytes.size > limit) return tooLarge()
            return byteRangeResponse(
                bytes = bytes,
                mime = mime,
                encoding = encoding,
                rangeHeader = rangeHeader,
                headOnly = headOnly,
                csp = csp,
                cacheControl = "no-store",
            )
        }

        val range = DocumentSecurity.parseRange(rangeHeader, size)
        if (range == DocumentRange.Unsatisfiable) {
            val headers =
                baseHeaders(mime, encoding, csp, "no-store") +
                    ("Content-Range" to "bytes */$size") +
                    ("Accept-Ranges" to "bytes")
            return response(416, "Range Not Satisfiable", mime, encoding, ByteArray(0), headers)
        }
        val partial = range as? DocumentRange.Partial
        val start = partial?.start ?: 0L
        val end = partial?.end ?: (size - 1L)
        val length = end - start + 1L
        val headers =
            (baseHeaders(mime, encoding, csp, "no-store") +
                ("Content-Length" to length.toString()) +
                ("Accept-Ranges" to "bytes")).toMutableMap()
        if (partial != null) headers["Content-Range"] = DocumentSecurity.contentRange(partial, size)
        val status = if (partial != null) 206 else 200
        val reason = if (partial != null) "Partial Content" else "OK"
        if (headOnly) {
            return response(status, reason, mime, encoding, ByteArray(0), headers)
        }
        val stream = resolver.openInputStream(uri) ?: return notFound()
        try {
            skipFully(stream, start)
            val bounded = LimitedInputStream(stream, length)
            return WebResourceResponse(mime, encoding, status, reason, headers, bounded)
        } catch (error: Exception) {
            runCatching { stream.close() }
            throw error
        }
    }

    private fun siblingUri(relative: String): Uri? {
        val document = runCatching { Uri.parse(request.uri) }.getOrNull() ?: return null
        val segments = document.pathSegments
        val treeIndex = segments.indexOf("tree")
        if (treeIndex < 0 || segments.size <= treeIndex + 1) return null
        val authority = document.authority ?: return null
        return try {
            val treeId = segments[treeIndex + 1]
            val documentId = DocumentsContract.getDocumentId(document)
            val parent = documentId.substringBeforeLast('/', "")
            val safe = DocumentSecurity.safeRelativePath(relative) ?: return null
            val childId =
                when {
                    parent.isEmpty() -> safe
                    parent.endsWith(":") -> "$parent$safe"
                    else -> "$parent/$safe"
                }
            val treeUri = DocumentsContract.buildTreeDocumentUri(authority, treeId)
            DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
        } catch (_: Exception) {
            null
        }
    }

    private fun querySize(uri: Uri): Long? =
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                if (!cursor.moveToFirst()) return@use null
                val index = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (index < 0 || cursor.isNull(index)) null else cursor.getLong(index).takeIf { it >= 0L }
            }
        }.getOrNull()

    private fun byteRangeResponse(
        bytes: ByteArray,
        mime: String,
        encoding: String?,
        rangeHeader: String?,
        headOnly: Boolean,
        csp: String?,
        cacheControl: String,
    ): WebResourceResponse {
        val total = bytes.size.toLong()
        val range = DocumentSecurity.parseRange(rangeHeader, total)
        if (range == DocumentRange.Unsatisfiable) {
            val headers =
                baseHeaders(mime, encoding, csp, cacheControl) +
                    ("Content-Range" to "bytes */$total") +
                    ("Accept-Ranges" to "bytes")
            return response(416, "Range Not Satisfiable", mime, encoding, ByteArray(0), headers)
        }
        val partial = range as? DocumentRange.Partial
        val start = (partial?.start ?: 0L).toInt()
        val end = (partial?.end ?: (total - 1L)).toInt()
        val body = if (start == 0 && end == bytes.lastIndex) bytes else bytes.copyOfRange(start, end + 1)
        val headers =
            (baseHeaders(mime, encoding, csp, cacheControl) +
                ("Content-Length" to body.size.toString()) +
                ("Accept-Ranges" to "bytes")).toMutableMap()
        if (partial != null) headers["Content-Range"] = DocumentSecurity.contentRange(partial, total)
        val status = if (partial != null) 206 else 200
        val reason = if (partial != null) "Partial Content" else "OK"
        return response(
            status,
            reason,
            mime,
            encoding,
            if (headOnly) ByteArray(0) else body,
            headers,
        )
    }

    private fun baseHeaders(
        mime: String,
        encoding: String?,
        csp: String?,
        cacheControl: String,
    ): Map<String, String> {
        val headers = linkedMapOf<String, String>()
        headers["Content-Type"] =
            if (encoding != null && isTextMime(mime)) "$mime; charset=$encoding" else mime
        headers["Cache-Control"] = cacheControl
        headers["X-Content-Type-Options"] = "nosniff"
        headers["Referrer-Policy"] = "no-referrer"
        headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if (csp != null) headers["Content-Security-Policy"] = csp
        return headers
    }

    private fun response(
        status: Int,
        reason: String,
        mime: String,
        encoding: String?,
        bytes: ByteArray,
        headers: Map<String, String>,
    ): WebResourceResponse =
        WebResourceResponse(mime, encoding, status, reason, headers, ByteArrayInputStream(bytes))

    private fun forbidden(): WebResourceResponse =
        errorResponse(403, "Forbidden")

    private fun notFound(): WebResourceResponse =
        errorResponse(404, "Not Found")

    private fun serverError(): WebResourceResponse =
        errorResponse(500, "Internal Server Error")

    private fun methodNotAllowed(): WebResourceResponse =
        errorResponse(405, "Method Not Allowed")

    private fun tooLarge(): WebResourceResponse =
        errorResponse(413, "Payload Too Large")

    private fun errorResponse(status: Int, reason: String): WebResourceResponse {
        val mime = "text/plain"
        val headers = baseHeaders(mime, "utf-8", null, "no-store")
        return response(status, reason, mime, "utf-8", ByteArray(0), headers)
    }

    private fun findRange(headers: Map<String, String>): String? =
        headers.entries.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

    private fun isTextMime(mime: String): Boolean =
        mime.startsWith("text/") ||
            mime == "application/json" ||
            mime == "application/javascript" ||
            mime == "image/svg+xml" ||
            mime == "application/xml"

    private fun readBounded(input: InputStream, limit: Int): ByteArray {
        val out = ByteArrayOutputStream(minOf(limit, 64 * 1024))
        val buffer = ByteArray(16 * 1024)
        var remaining = limit
        var idle = 0
        while (remaining > 0) {
            val count = input.read(buffer, 0, minOf(buffer.size, remaining))
            if (count < 0) break
            if (count == 0) {
                idle += 1
                if (idle >= 8) break
                continue
            }
            idle = 0
            out.write(buffer, 0, count)
            remaining -= count
        }
        return out.toByteArray()
    }

    private fun skipFully(input: InputStream, bytes: Long) {
        var remaining = bytes
        val scratch = ByteArray(8 * 1024)
        while (remaining > 0L) {
            val skipped = input.skip(remaining)
            if (skipped > 0L) {
                remaining -= skipped
                continue
            }
            val read = input.read(scratch, 0, minOf(scratch.size.toLong(), remaining).toInt())
            if (read < 0) throw IOException("document stream ended before range start")
            remaining -= read
        }
    }

    private class LimitedInputStream(
        private val source: InputStream,
        private var remaining: Long,
    ) : InputStream() {
        override fun read(): Int {
            if (remaining <= 0L) return -1
            val value = source.read()
            if (value >= 0) remaining -= 1
            return value
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (remaining <= 0L) return -1
            val allowed = minOf(length.toLong(), remaining).toInt()
            val count = source.read(buffer, offset, allowed)
            if (count > 0) remaining -= count
            return count
        }

        override fun close() {
            source.close()
        }
    }

    companion object {
        private const val MAX_ASSET_BYTES = 32 * 1024 * 1024
    }
}
