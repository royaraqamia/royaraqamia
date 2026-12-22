package com.royaraqamia.app.viewer

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream

enum class ViewerLoadError {
    PERMISSION,
    MISSING,
    READ_FAILED,
}

data class ViewerFile(
    val uri: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long?,
    val lastModified: Long?,
    val kind: ViewerKind,
    val text: String? = null,
    val truncated: Boolean = false,
    val loadError: ViewerLoadError? = null,
    val sourceHost: String? = null,
    val sourceOffline: Boolean = false,
)

data class TextRead(val text: String, val truncated: Boolean)

sealed interface EnvSaveOutcome {
    data object Saved : EnvSaveOutcome

    data object NeedsSaveAs : EnvSaveOutcome

    data class Failed(val restored: Boolean) : EnvSaveOutcome
}

/** ContentResolver reads for the device viewer, bounded and off the UI thread. */
object ViewerFiles {
    const val DISPLAY_MAX_BYTES = 2 * 1024 * 1024
    const val EDIT_MAX_BYTES = 512 * 1024
    const val MAX_LINES = 2_000
    const val ENV_MASK = "••••••"

    fun load(context: Context, rawUri: String, mimeHint: String): ViewerFile {
        val resolver = context.contentResolver
        val uri = Uri.parse(rawUri)
        val fallbackName = fallbackDisplayName(rawUri)

        var displayName: String? = null
        var sizeBytes: Long? = null
        var lastModified: Long? = null
        try {
            resolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let {
                        displayName = cursor.getString(it)
                    }
                    cursor.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 }?.let {
                        if (!cursor.isNull(it)) sizeBytes = cursor.getLong(it)
                    }
                    cursor
                        .getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                        .takeIf { it >= 0 }
                        ?.let { if (!cursor.isNull(it)) lastModified = cursor.getLong(it) }
                }
            }
        } catch (_: SecurityException) {
            return errorFile(rawUri, fallbackName, ViewerLoadError.PERMISSION)
        } catch (_: Exception) {
            // Metadata is optional; opening the stream below is the real check.
        }

        val name = sanitizeDisplayName(displayName) ?: fallbackName
        val mime =
            try {
                resolver.getType(uri) ?: mimeHint.substringBefore(';').trim().lowercase()
            } catch (_: Exception) {
                mimeHint.substringBefore(';').trim().lowercase()
            }

        val header =
            try {
                resolver.openInputStream(uri)?.use { readUpTo(it, ViewerFormat.HEADER_BYTES) }
                    ?: return errorFile(rawUri, name, ViewerLoadError.MISSING)
            } catch (_: SecurityException) {
                return errorFile(rawUri, name, ViewerLoadError.PERMISSION)
            } catch (_: FileNotFoundException) {
                return errorFile(rawUri, name, ViewerLoadError.MISSING)
            } catch (_: IOException) {
                return errorFile(rawUri, name, ViewerLoadError.READ_FAILED)
            } catch (_: Exception) {
                return errorFile(rawUri, name, ViewerLoadError.READ_FAILED)
            }

        val kind = ViewerFormat.classify(name, mime, header)
        var text: String? = null
        var truncated = false
        if (kind == ViewerKind.TEXT || kind == ViewerKind.ENV) {
            try {
                val read = readText(context, rawUri)
                text = read.text
                truncated = read.truncated
            } catch (_: SecurityException) {
                return errorFile(rawUri, name, ViewerLoadError.PERMISSION, mime, sizeBytes, lastModified, kind)
            } catch (_: FileNotFoundException) {
                return errorFile(rawUri, name, ViewerLoadError.MISSING, mime, sizeBytes, lastModified, kind)
            } catch (_: IOException) {
                return errorFile(rawUri, name, ViewerLoadError.READ_FAILED, mime, sizeBytes, lastModified, kind)
            } catch (_: Exception) {
                return errorFile(rawUri, name, ViewerLoadError.READ_FAILED, mime, sizeBytes, lastModified, kind)
            }
        }

        return ViewerFile(
            uri = rawUri,
            displayName = name,
            mimeType = mime,
            sizeBytes = sizeBytes,
            lastModified = lastModified,
            kind = kind,
            text = text,
            truncated = truncated,
        )
    }

    /** Reads at most DISPLAY_MAX_BYTES + 1 so the truncation flag is exact. */
    @Throws(IOException::class)
    fun readText(context: Context, rawUri: String): TextRead {
        val uri = Uri.parse(rawUri)
        val stream =
            context.contentResolver.openInputStream(uri) ?: throw FileNotFoundException(rawUri)
        val bytes = stream.use { readUpTo(it, DISPLAY_MAX_BYTES + 1) }
        val truncated = bytes.size > DISPLAY_MAX_BYTES
        val slice = if (truncated) bytes.copyOf(DISPLAY_MAX_BYTES) else bytes
        var text = slice.toString(Charsets.UTF_8)
        if (text.startsWith("\uFEFF")) text = text.substring(1)
        return TextRead(text, truncated)
    }

    /**
     * Writes an `.env` in place when the provider grants write access, keeping
     * the original bytes until the write commits. No grant or no truncate mode
     * asks the caller for Save As instead; a failed write restores the original.
     */
    fun saveEnv(context: Context, rawUri: String, newText: String): EnvSaveOutcome {
        val uri = Uri.parse(rawUri)
        val resolver = context.contentResolver
        val original =
            try {
                resolver.openInputStream(uri)?.use { readUpTo(it, EDIT_MAX_BYTES + 1) }
            } catch (_: SecurityException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: FileNotFoundException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: IOException) {
                return EnvSaveOutcome.Failed(restored = true)
            } catch (_: Exception) {
                return EnvSaveOutcome.NeedsSaveAs
            } ?: return EnvSaveOutcome.NeedsSaveAs

        val bytes = newText.toByteArray(Charsets.UTF_8)
        if (original.size > EDIT_MAX_BYTES || bytes.size > EDIT_MAX_BYTES) {
            return EnvSaveOutcome.Failed(restored = true)
        }

        val output =
            try {
                resolver.openOutputStream(uri, "wt")
            } catch (_: SecurityException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: FileNotFoundException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: IllegalArgumentException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: UnsupportedOperationException) {
                return EnvSaveOutcome.NeedsSaveAs
            } catch (_: IOException) {
                return EnvSaveOutcome.Failed(restored = true)
            } catch (_: Exception) {
                return EnvSaveOutcome.NeedsSaveAs
            } ?: return EnvSaveOutcome.NeedsSaveAs

        val written =
            try {
                output.use {
                    it.write(bytes)
                    it.flush()
                }
                true
            } catch (_: Exception) {
                false
            }
        if (written) {
            // A provider that ignores "wt" (append-only or a broken mode) must
            // not leave a half-rewritten secrets file behind.
            val readBack =
                try {
                    resolver.openInputStream(uri)?.use { readUpTo(it, bytes.size + 1) }
                } catch (_: Exception) {
                    null
                }
            if (readBack != null && readBack.contentEquals(bytes)) return EnvSaveOutcome.Saved
        }

        val restored =
            try {
                resolver.openOutputStream(uri, "wt")?.use {
                    it.write(original)
                    it.flush()
                } != null &&
                    resolver.openInputStream(uri)?.use { readUpTo(it, original.size + 1) }
                        ?.contentEquals(original) == true
            } catch (_: Exception) {
                false
            }
        return EnvSaveOutcome.Failed(restored)
    }

    fun writeTextToUri(context: Context, rawUri: String, text: String): Boolean {
        val target = Uri.parse(rawUri)
        val output =
            try {
                context.contentResolver.openOutputStream(target, "wt")
            } catch (_: Exception) {
                null
            }
        if (output == null) {
            deleteTarget(context, target)
            return false
        }
        return try {
            output.use {
                it.write(text.toByteArray(Charsets.UTF_8))
                it.flush()
            }
            true
        } catch (_: Exception) {
            deleteTarget(context, target)
            false
        }
    }

    fun copyToUri(context: Context, sourceRawUri: String, targetRawUri: String): Boolean {
        val targetUri = Uri.parse(targetRawUri)
        val source =
            try {
                context.contentResolver.openInputStream(Uri.parse(sourceRawUri))
            } catch (_: Exception) {
                null
            } ?: return false
        return try {
            source.use { input ->
                val target =
                    context.contentResolver.openOutputStream(targetUri, "wt") ?: return false
                try {
                    target.use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                        }
                        output.flush()
                    }
                    true
                } catch (_: Exception) {
                    deleteTarget(context, targetUri)
                    false
                }
            }
        } catch (_: Exception) {
            deleteTarget(context, targetUri)
            false
        }
    }

    /** Saves an `.env` copy in Downloads with its exact name on Android 10+. */
    fun saveEnvToDownloads(context: Context, displayName: String, text: String): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val resolver = context.contentResolver
        val values =
            ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, displayName)
                put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream")
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
        val uri =
            try {
                resolver.insert(
                    MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    values,
                )
            } catch (_: Exception) {
                null
            } ?: return null
        return try {
            val output = resolver.openOutputStream(uri) ?: error("no output stream")
            output.use {
                it.write(text.toByteArray(Charsets.UTF_8))
                it.flush()
            }
            resolver.update(
                uri,
                ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) },
                null,
                null,
            )
            uri.toString()
        } catch (_: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            null
        }
    }

    private fun deleteTarget(context: Context, uri: Uri) {
        runCatching {
            if (context.contentResolver.delete(uri, null, null) > 0) return
        }
        runCatching { DocumentsContract.deleteDocument(context.contentResolver, uri) }
    }

    /** Masks every non-empty value after the first `=` on each line. */
    fun maskEnv(text: String): String =
        text.split("\n").joinToString("\n") { line ->
            val equals = line.indexOf('=')
            if (equals < 0 || line.substring(equals + 1).trim().isEmpty()) {
                line
            } else {
                line.substring(0, equals + 1) + " " + ENV_MASK
            }
        }

    fun editableEnvBytes(file: ViewerFile): Boolean =
        !file.truncated &&
            file.kind == ViewerKind.ENV &&
            file.text != null &&
            file.text.toByteArray(Charsets.UTF_8).size <= EDIT_MAX_BYTES

    fun lineCountLimited(text: String): Int = text.count { it == '\n' } + 1

    private fun errorFile(
        rawUri: String,
        name: String,
        error: ViewerLoadError,
        mime: String = "",
        size: Long? = null,
        modified: Long? = null,
        kind: ViewerKind = ViewerKind.UNKNOWN,
    ) = ViewerFile(
        uri = rawUri,
        displayName = name,
        mimeType = mime,
        sizeBytes = size,
        lastModified = modified,
        kind = kind,
        loadError = error,
    )

    private fun readUpTo(input: InputStream, limit: Int): ByteArray {
        val output = ByteArrayOutputStream(minOf(limit, 64 * 1024))
        val buffer = ByteArray(8 * 1024)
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
            output.write(buffer, 0, count)
            remaining -= count
        }
        return output.toByteArray()
    }

    private fun sanitizeDisplayName(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        val leaf = value.substringAfterLast('/').substringAfterLast('\\')
        val cleaned = leaf.filterNot { it.isISOControl() }.trim().take(255)
        return cleaned.ifEmpty { null }
    }

    private fun fallbackDisplayName(rawUri: String): String {
        val segment =
            try {
                Uri.parse(rawUri).lastPathSegment?.let { Uri.decode(it) }
            } catch (_: Exception) {
                null
            }
        return sanitizeDisplayName(segment) ?: "file"
    }
}
