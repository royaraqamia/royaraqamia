package com.royaraqamia.app.viewer

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.DocumentsContract
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ViewerFoldersRobolectricTest {
    private lateinit var context: Context
    private lateinit var provider: FolderProvider
    private lateinit var treeUri: Uri

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        provider = FolderProvider()
        provider.attachInfo(context, ProviderInfo().apply { authority = AUTHORITY })
        ShadowContentResolver.registerProviderInternal(AUTHORITY, provider)
        treeUri = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root")
    }

    @After
    fun tearDown() {
        ShadowContentResolver.reset()
    }

    @Test
    fun `folder ids and document uris stay under the chosen tree`() {
        assertEquals("root", ViewerFolders.rootDocumentId(treeUri))
        val child = ViewerFolders.documentUri(treeUri, "root/sub/page.html")
        assertEquals(AUTHORITY, child.authority)
        assertTrue(child.toString().contains("/tree/root/document/"))
        assertEquals("root/sub/page.html", DocumentsContract.getDocumentId(child))
    }

    @Test
    fun `listing shows directories and classifiable files in stable order`() {
        provider.rows =
            listOf(
                FolderProvider.Row("f2", "zeta.pdf", "application/pdf", 100L),
                FolderProvider.Row("d1", "Pictures", DocumentsContract.Document.MIME_TYPE_DIR, null),
                FolderProvider.Row("f1", "alpha.txt", "text/plain", 10L),
                FolderProvider.Row("u1", "blob.bin", "application/octet-stream", 20L),
                FolderProvider.Row("f3", ".env", "application/octet-stream", 5L),
            )
        val result = ViewerFolders.list(context, treeUri, "root") as ViewerFolderResult.Ok
        val entries = result.listing.entries
        assertEquals(listOf("Pictures", ".env", "alpha.txt", "zeta.pdf"), entries.map { it.name })
        assertTrue(entries[0].isDirectory)
        assertNull(entries[0].kind)
        assertEquals(ViewerKind.ENV, entries[1].kind)
        assertEquals(ViewerKind.TEXT, entries[2].kind)
        assertEquals(ViewerKind.PDF, entries[3].kind)
        assertFalse(result.listing.truncated)
    }

    @Test
    fun `listing is bounded and permission loss is distinct`() {
        provider.rows =
            (0..ViewerFolders.MAX_ENTRIES + 5).map { index ->
                FolderProvider.Row("f$index", "file$index.txt", "text/plain", 1L)
            }
        val bounded = ViewerFolders.list(context, treeUri, "root") as ViewerFolderResult.Ok
        assertEquals(ViewerFolders.MAX_ENTRIES, bounded.listing.entries.size)
        assertTrue(bounded.listing.truncated)

        provider.deny = true
        assertEquals(
            ViewerFolderResult.Failed(ViewerFolderError.PERMISSION),
            ViewerFolders.list(context, treeUri, "root"),
        )
        provider.deny = false
        provider.fail = true
        assertEquals(
            ViewerFolderResult.Failed(ViewerFolderError.IO),
            ViewerFolders.list(context, treeUri, "root"),
        )
        provider.fail = false
        assertNotNull(ViewerFolders.list(context, treeUri, "root"))
    }

    private class FolderProvider : ContentProvider() {
        data class Row(
            val id: String,
            val name: String,
            val mime: String,
            val size: Long?,
        )

        var rows: List<Row> = emptyList()
        var deny = false
        var fail = false

        override fun onCreate(): Boolean = true

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?,
        ): Cursor {
            if (deny) throw SecurityException("denied")
            if (fail) throw IllegalStateException("failed")
            val columns =
                projection ?: arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                )
            val cursor = MatrixCursor(columns)
            for (row in rows) {
                val values =
                    columns.map { column ->
                        when (column) {
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID -> row.id
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME -> row.name
                            DocumentsContract.Document.COLUMN_MIME_TYPE -> row.mime
                            DocumentsContract.Document.COLUMN_SIZE -> row.size
                            DocumentsContract.Document.COLUMN_LAST_MODIFIED -> 123L
                            else -> null
                        }
                    }.toTypedArray()
                cursor.addRow(values)
            }
            return cursor
        }

        override fun getType(uri: Uri): String? = null

        override fun insert(uri: Uri, values: ContentValues?): Uri? = null

        override fun delete(
            uri: Uri,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0

        override fun update(
            uri: Uri,
            values: ContentValues?,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0
    }

    companion object {
        private const val AUTHORITY = "com.royaraqamia.test.folders"
    }
}
