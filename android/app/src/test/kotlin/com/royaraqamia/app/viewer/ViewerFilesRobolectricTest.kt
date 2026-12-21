package com.royaraqamia.app.viewer

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.test.core.app.ApplicationProvider
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ViewerFilesRobolectricTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var root: File
    private lateinit var provider: TestProvider

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        root = temporary.newFolder("provider")
        provider = TestProvider(root)
        provider.attachInfo(context, ProviderInfo().apply { authority = AUTHORITY })
        ShadowContentResolver.registerProviderInternal(AUTHORITY, provider)
    }

    @After
    fun tearDown() {
        ShadowContentResolver.reset()
    }

    private fun uri(name: String) = "content://$AUTHORITY/$name"

    @Test
    fun `load reads metadata and classifies a provider env file`() {
        File(root, ".env").writeText("API_KEY=secret\n")
        val file = ViewerFiles.load(context, uri(".env"), "")
        assertEquals(".env", file.displayName)
        assertEquals(ViewerKind.ENV, file.kind)
        assertEquals("API_KEY=secret\n", file.text)
        assertTrue(ViewerFiles.editableEnvBytes(file))
    }

    @Test
    fun `a provider permission loss becomes a retryable load error`() {
        File(root, ".env").writeText("API_KEY=secret\n")
        provider.refuseRead = true
        val file = ViewerFiles.load(context, uri(".env"), "")
        assertEquals(ViewerLoadError.PERMISSION, file.loadError)
        assertFalse(ViewerFiles.editableEnvBytes(file))
    }

    @Test
    fun `env save writes in place when the provider allows it`() {
        val source = File(root, ".env").apply { writeText("API_KEY=secret\n") }
        val file = ViewerFiles.load(context, uri(".env"), "")
        assertEquals(EnvSaveOutcome.Saved, ViewerFiles.saveEnv(context, file.uri, "API_KEY=new\nLIST=1\n"))
        assertEquals("API_KEY=new\nLIST=1\n", source.readText())
    }

    @Test
    fun `a read-only provider asks for save as and keeps the original bytes`() {
        val source = File(root, ".env").apply { writeText("API_KEY=secret\n") }
        provider.refuseWrite = true
        assertEquals(
            EnvSaveOutcome.NeedsSaveAs,
            ViewerFiles.saveEnv(context, uri(".env"), "API_KEY=changed\n"),
        )
        assertEquals("API_KEY=secret\n", source.readText())
    }

    @Test
    fun `write and copy helpers target a new provider document`() {
        val source = File(root, "photo.bin").apply { writeText("image-bytes") }
        assertTrue(ViewerFiles.writeTextToUri(context, uri("draft.env"), "A=1\n"))
        assertEquals("A=1\n", File(root, "draft.env").readText())
        assertTrue(ViewerFiles.copyToUri(context, uri("photo.bin"), uri("copy.bin")))
        assertEquals(source.readText(), File(root, "copy.bin").readText())
    }

    @Test
    fun `readText caps a large provider stream and reports truncation`() {
        File(root, "big.txt").writeText("x".repeat(ViewerFiles.DISPLAY_MAX_BYTES + 10))
        val read = ViewerFiles.readText(context, uri("big.txt"))
        assertTrue(read.truncated)
        assertEquals(ViewerFiles.DISPLAY_MAX_BYTES, read.text.length)
    }

    private class TestProvider(private val directory: File) : ContentProvider() {
        var refuseRead = false
        var refuseWrite = false

        override fun onCreate(): Boolean = true

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?,
        ): Cursor {
            val file = fileFor(uri)
            val cursor =
                MatrixCursor(
                    arrayOf(
                        OpenableColumns.DISPLAY_NAME,
                        OpenableColumns.SIZE,
                        DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                    )
                )
            cursor.addRow(arrayOf(file.name, file.length(), file.lastModified()))
            return cursor
        }

        override fun getType(uri: Uri): String = "text/plain"

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            val file = fileFor(uri)
            val write = mode.contains('w') || mode.contains('a')
            if (write && refuseWrite) throw SecurityException("write refused")
            if (!write && refuseRead) throw SecurityException("read refused")
            val flags =
                when {
                    !write -> ParcelFileDescriptor.MODE_READ_ONLY
                    mode.contains('t') ->
                        ParcelFileDescriptor.MODE_READ_WRITE or
                            ParcelFileDescriptor.MODE_CREATE or
                            ParcelFileDescriptor.MODE_TRUNCATE
                    else ->
                        ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_CREATE
                }
            return ParcelFileDescriptor.open(file, flags)
        }

        override fun insert(uri: Uri, values: ContentValues?): Uri? = null

        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

        override fun update(
            uri: Uri,
            values: ContentValues?,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0

        private fun fileFor(uri: Uri): File = File(directory, requireNotNull(uri.lastPathSegment))
    }

    companion object {
        private const val AUTHORITY = "com.royaraqamia.test.viewer"
    }
}
