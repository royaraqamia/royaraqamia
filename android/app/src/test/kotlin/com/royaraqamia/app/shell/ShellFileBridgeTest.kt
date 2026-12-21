package com.royaraqamia.app.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShellFileBridgeTest {
    @Test
    fun acceptsOnlyHttpUrlsWithoutCredentials() {
        assertTrue(ShellFileBridge.isAllowedUrl("https://storage.test/file.wav?token=signed"))
        assertTrue(ShellFileBridge.isAllowedUrl("http://cdn.test/file.pdf"))
        assertFalse(ShellFileBridge.isAllowedUrl("file:///sdcard/file.pdf"))
        assertFalse(ShellFileBridge.isAllowedUrl("content://media/external/file"))
        assertFalse(ShellFileBridge.isAllowedUrl("javascript:alert(1)"))
        assertFalse(ShellFileBridge.isAllowedUrl("https://user:pass@storage.test/file.wav"))
        assertFalse(ShellFileBridge.isAllowedUrl(""))
    }

    @Test
    fun stripsPathsAndControlCharactersFromTheSavedName() {
        assertEquals("تقرير.pdf", ShellFileBridge.safeFileName("../folder/تقرير.pdf"))
        assertEquals("clip.wav", ShellFileBridge.safeFileName("C:\\Downloads\\clip.wav"))
        assertEquals("download", ShellFileBridge.safeFileName("   "))
        assertEquals("ab", ShellFileBridge.safeFileName("a\u0000b"))
    }

    @Test
    fun normalisesTheDownloadMime() {
        assertEquals("audio/wav", ShellFileBridge.cleanMime("AUDIO/WAV"))
        assertEquals("application/octet-stream", ShellFileBridge.cleanMime("not a mime"))
        assertEquals("application/octet-stream", ShellFileBridge.cleanMime(null))
    }
}
