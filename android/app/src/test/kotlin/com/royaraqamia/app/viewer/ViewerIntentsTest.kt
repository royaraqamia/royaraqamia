package com.royaraqamia.app.viewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerIntentsTest {
    private fun read(
        action: String?,
        data: String? = null,
        mime: String? = null,
        streams: List<String> = emptyList(),
        clip: List<String> = emptyList(),
        write: Boolean = false,
    ) = ViewerIntents.read(action, data, mime, streams, clip, write)

    @Test
    fun `view accepts one content uri and normalises the mime hint`() {
        val entry =
            read(
                "android.intent.action.VIEW",
                data = "content://com.example.file/1",
                mime = " IMAGE/PNG ; charset=binary",
            ) as ViewerEntry.Files
        assertEquals(ViewerAction.VIEW, entry.action)
        assertEquals(listOf("content://com.example.file/1"), entry.uris)
        assertEquals("image/png", entry.mimeHint)
    }

    @Test
    fun `view rejects missing and non-content uris`() {
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.NO_FILE),
            read("android.intent.action.VIEW"),
        )
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.BAD_URI),
            read("android.intent.action.VIEW", data = "file:///sdcard/a.png"),
        )
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.BAD_URI),
            read("android.intent.action.VIEW", data = "https://example.com/a.png"),
        )
    }

    @Test
    fun `send prefers its stream and falls back to clip data`() {
        val fromStream =
            read(
                "android.intent.action.SEND",
                streams = listOf("content://p/a"),
                clip = listOf("content://p/b"),
            ) as ViewerEntry.Files
        assertEquals(listOf("content://p/a"), fromStream.uris)

        val fromClip =
            read(
                "android.intent.action.SEND",
                clip = listOf("content://p/b"),
            ) as ViewerEntry.Files
        assertEquals(listOf("content://p/b"), fromClip.uris)
    }

    @Test
    fun `multiple files are deduplicated and capped`() {
        val repeated =
            read(
                "android.intent.action.SEND_MULTIPLE",
                streams = listOf("content://p/a", "content://p/a", "content://p/b"),
            ) as ViewerEntry.Files
        assertEquals(listOf("content://p/a", "content://p/b"), repeated.uris)

        val many = (1..(ViewerFormat.MAX_FILES + 1)).map { "content://p/$it" }
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.TOO_MANY),
            read("android.intent.action.SEND_MULTIPLE", streams = many),
        )
    }

    @Test
    fun `one foreign uri rejects the whole share`() {
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.BAD_URI),
            read(
                "android.intent.action.SEND_MULTIPLE",
                streams = listOf("content://p/a", "file:///sdcard/b"),
            ),
        )
    }

    @Test
    fun `content uris need a non-blank authority and no loose whitespace`() {
        assertTrue(ViewerIntents.isContentUri("content://com.example.provider/doc/1"))
        assertTrue(ViewerIntents.isContentUri("CONTENT://com.example.provider/doc/1"))
        assertFalse(ViewerIntents.isContentUri("content://"))
        assertFalse(ViewerIntents.isContentUri("content:///no-authority"))
        assertFalse(ViewerIntents.isContentUri("content://?query-only"))
        assertFalse(ViewerIntents.isContentUri("content://p/a b"))
        assertFalse(ViewerIntents.isContentUri("content://p/a\n"))
    }

    @Test
    fun `custom actions are the shortcut doors, and unknown actions have no file`() {
        assertEquals(ViewerEntry.OpenPicker, read(ViewerIntents.ACTION_OPEN_PICKER))
        assertEquals(ViewerEntry.OpenFolder, read(ViewerIntents.ACTION_OPEN_FOLDER))
        assertEquals(ViewerEntry.OpenLink, read(ViewerIntents.ACTION_OPEN_LINK))
        assertEquals(ViewerEntry.Settings, read(ViewerIntents.ACTION_SETTINGS))
        assertEquals(
            ViewerEntry.Invalid(ViewerEntryError.NO_FILE),
            read("android.intent.action.MAIN"),
        )
    }

    @Test
    fun `write access is carried but not invented`() {
        val entry =
            read(
                "android.intent.action.VIEW",
                data = "content://p/.env",
                write = true,
            ) as ViewerEntry.Files
        assertTrue(entry.writeGranted)
    }
}
