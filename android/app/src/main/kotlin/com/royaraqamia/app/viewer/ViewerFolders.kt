package com.royaraqamia.app.viewer

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import java.util.Locale

data class ViewerFolderEntry(
    val documentId: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long?,
    val lastModified: Long?,
    val kind: ViewerKind?,
    val isDirectory: Boolean,
)

data class ViewerFolderListing(
    val documentId: String,
    val entries: List<ViewerFolderEntry>,
    val truncated: Boolean,
)

enum class ViewerFolderError {
    PERMISSION,
    IO,
}

sealed interface ViewerFolderResult {
    data class Ok(val listing: ViewerFolderListing) : ViewerFolderResult

    data class Failed(val error: ViewerFolderError) : ViewerFolderResult
}

/**
 * Read-only SAF folder browsing under one user-picked tree grant (ADR-0297
 * Phase 5). Only direct children of the chosen tree are queried; no recursive
 * crawl and no access outside the persisted grant.
 */
object ViewerFolders {
    const val MAX_ENTRIES = 500

    fun rootDocumentId(treeUri: Uri): String? =
        runCatching { DocumentsContract.getTreeDocumentId(treeUri) }
            .getOrNull()
            ?.takeIf { it.isNotBlank() }

    fun documentUri(treeUri: Uri, documentId: String): Uri =
        DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)

    fun list(context: Context, treeUri: Uri, parentDocumentId: String): ViewerFolderResult {
        val childrenUri =
            try {
                DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId)
            } catch (_: Exception) {
                return ViewerFolderResult.Failed(ViewerFolderError.IO)
            }
        val projection =
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            )
        return try {
            val cursor =
                context.contentResolver.query(childrenUri, projection, null, null, null)
                    ?: return ViewerFolderResult.Failed(ViewerFolderError.IO)
            cursor.use {
                val idIndex = it.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameIndex = it.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeIndex = it.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val sizeIndex = it.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                val modifiedIndex =
                    it.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                if (idIndex < 0 || nameIndex < 0) {
                    return ViewerFolderResult.Failed(ViewerFolderError.IO)
                }
                val entries = mutableListOf<ViewerFolderEntry>()
                var truncated = false
                while (it.moveToNext()) {
                    if (entries.size >= MAX_ENTRIES) {
                        truncated = true
                        break
                    }
                    val id = it.getString(idIndex)?.trim().orEmpty()
                    if (id.isEmpty()) continue
                    val rawName = it.getString(nameIndex)
                    val name =
                        ViewerApk.sanitizeLabel(rawName) ?: continue
                    val mime = if (mimeIndex >= 0 && !it.isNull(mimeIndex)) it.getString(mimeIndex) ?: "" else ""
                    val isDirectory = mime == DocumentsContract.Document.MIME_TYPE_DIR
                    val size =
                        if (!isDirectory && sizeIndex >= 0 && !it.isNull(sizeIndex)) {
                            it.getLong(sizeIndex).takeIf { value -> value >= 0L }
                        } else {
                            null
                        }
                    val modified =
                        if (modifiedIndex >= 0 && !it.isNull(modifiedIndex)) {
                            it.getLong(modifiedIndex).takeIf { value -> value > 0L }
                        } else {
                            null
                        }
                    if (isDirectory) {
                        entries.add(
                            ViewerFolderEntry(
                                documentId = id,
                                name = name,
                                mimeType = mime,
                                sizeBytes = null,
                                lastModified = modified,
                                kind = null,
                                isDirectory = true,
                            )
                        )
                    } else {
                        val kind = ViewerFormat.classify(name, mime, null)
                        if (kind == ViewerKind.UNKNOWN) continue
                        entries.add(
                            ViewerFolderEntry(
                                documentId = id,
                                name = name,
                                mimeType = ViewerRemote.normalizeMime(mime).orEmpty(),
                                sizeBytes = size,
                                lastModified = modified,
                                kind = kind,
                                isDirectory = false,
                            )
                        )
                    }
                }
                val sorted =
                    entries.sortedWith(
                        compareBy<ViewerFolderEntry> { !it.isDirectory }
                            .thenBy { it.name.lowercase(Locale.ROOT) }
                    )
                ViewerFolderResult.Ok(
                    ViewerFolderListing(
                        documentId = parentDocumentId,
                        entries = sorted,
                        truncated = truncated,
                    )
                )
            }
        } catch (_: SecurityException) {
            ViewerFolderResult.Failed(ViewerFolderError.PERMISSION)
        } catch (_: Exception) {
            ViewerFolderResult.Failed(ViewerFolderError.IO)
        }
    }

    fun takePersistableGrant(context: Context, treeUri: Uri): Boolean =
        try {
            context.contentResolver.takePersistableUriPermission(
                treeUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }

    fun releaseGrant(context: Context, rawUri: String) {
        runCatching {
            context.contentResolver.releasePersistableUriPermission(
                Uri.parse(rawUri),
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
        }
    }
}
