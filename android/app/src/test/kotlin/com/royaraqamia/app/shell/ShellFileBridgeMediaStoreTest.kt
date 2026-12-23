package com.royaraqamia.app.shell

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.util.Base64
import org.json.JSONObject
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
class ShellFileBridgeMediaStoreTest {
    @get:Rule val temporary = TemporaryFolder()

    private lateinit var context: Context
    private lateinit var provider: RenamingMediaProvider

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        provider = RenamingMediaProvider(temporary.newFolder("downloads"))
        provider.attachInfo(context, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, provider)
    }

    @After
    fun tearDown() {
        ShadowContentResolver.reset()
    }

    @Test
    fun `a duplicate save retries with the suffix before the extension`() {
        val bridge = ShellFileBridge(context, {})
        try {
            val first =
                bridge.handle(
                    "saveBase64",
                    base64Payload("first clip", "voice-note.wav", "audio/wav"),
                )
            val second =
                bridge.handle(
                    "saveBase64",
                    base64Payload("second clip", "voice-note.wav", "audio/wav"),
                )

            assertTrue(first.toString(), first.getBoolean("ok"))
            assertEquals("voice-note.wav", first.getString("fileName"))
            assertTrue(second.toString(), second.getBoolean("ok"))
            assertEquals("voice-note (1).wav", second.getString("fileName"))
            assertFalse(provider.names.any { it.endsWith("wav (1)") })
            assertEquals("first clip", File(provider.directory, "voice-note.wav").readText())
            assertEquals("second clip", File(provider.directory, "voice-note (1).wav").readText())
        } finally {
            bridge.close()
        }
    }

    private fun base64Payload(text: String, name: String, mimeType: String): String {
        val encoded = Base64.getEncoder().encodeToString(text.toByteArray())
        return JSONObject()
            .put("base64", encoded)
            .put("fileName", name)
            .put("mimeType", mimeType)
            .toString()
    }

    /**
     * Mimics the ColorOS provider, which appends ` (1)` after the extension
     * when a display name already exists in Downloads.
     */
    private class RenamingMediaProvider(val directory: File) : ContentProvider() {
        private var nextId = 0
        private val idToName = mutableMapOf<String, String>()
        val names: MutableSet<String> = mutableSetOf()

        override fun onCreate(): Boolean = true

        override fun insert(uri: Uri, values: ContentValues?): Uri {
            val requested = values?.getAsString(MediaStore.Downloads.DISPLAY_NAME) ?: "download"
            var stored = requested
            var index = 0
            while (names.contains(stored)) {
                index += 1
                stored = "$requested ($index)"
            }
            names += stored
            val id = (++nextId).toString()
            idToName[id] = stored
            File(directory, stored).createNewFile()
            return Uri.withAppendedPath(uri, id)
        }

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?,
        ): Cursor? {
            val name = idToName[uri.lastPathSegment ?: return null] ?: return null
            val columns =
                projection ?: arrayOf(MediaStore.Downloads.DISPLAY_NAME)
            val cursor = MatrixCursor(columns)
            cursor.addRow(columns.map { if (it == MediaStore.Downloads.DISPLAY_NAME) name else null })
            return cursor
        }

        override fun getType(uri: Uri): String = "application/octet-stream"

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            val name = idToName[uri.lastPathSegment] ?: throw java.io.FileNotFoundException()
            val file = File(directory, name)
            val flags =
                when {
                    mode.contains('w') && mode.contains('t') ->
                        ParcelFileDescriptor.MODE_READ_WRITE or
                            ParcelFileDescriptor.MODE_CREATE or
                            ParcelFileDescriptor.MODE_TRUNCATE
                    mode.contains('w') ->
                        ParcelFileDescriptor.MODE_WRITE_ONLY or ParcelFileDescriptor.MODE_CREATE
                    else -> ParcelFileDescriptor.MODE_READ_ONLY
                }
            return ParcelFileDescriptor.open(file, flags)
        }

        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
            val id = uri.lastPathSegment ?: return 0
            val name = idToName.remove(id) ?: return 0
            names -= name
            File(directory, name).delete()
            return 1
        }

        override fun update(
            uri: Uri,
            values: ContentValues?,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 1
    }
}
