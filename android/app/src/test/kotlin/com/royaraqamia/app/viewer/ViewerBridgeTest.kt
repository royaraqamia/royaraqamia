package com.royaraqamia.app.viewer

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ViewerBridgeTest {
    @get:Rule
    val temporary = TemporaryFolder()

    @Test
    fun `trusted origins are the first-party site and the bundled localhost document`() {
        assertTrue(ViewerBridge.isTrustedOrigin("https://royaraqamia.com/chats/1"))
        assertTrue(ViewerBridge.isTrustedOrigin("https://app.royaraqamia.com/"))
        assertTrue(ViewerBridge.isTrustedOrigin("https://localhost/index.html"))
        assertTrue(ViewerBridge.isTrustedOrigin("http://localhost:3000/"))
        assertFalse(ViewerBridge.isTrustedOrigin("http://royaraqamia.com/"))
        assertFalse(ViewerBridge.isTrustedOrigin("https://royaraqamia.com.evil.test/"))
        assertFalse(ViewerBridge.isTrustedOrigin("file:///sdcard/page.html"))
        assertFalse(ViewerBridge.isTrustedOrigin("javascript:alert(1)"))
        assertFalse(ViewerBridge.isTrustedOrigin(null))
        assertFalse(ViewerBridge.isTrustedOrigin(""))
    }

    @Test
    fun `data urls decode base64, percent text and unicode within bounds`() {
        val png =
            ViewerBridge.decodeDataUrl("data:image/png;base64,iVBORw0KGgo=")
        assertNotNull(png)
        assertEquals("image/png", png!!.mimeType)
        assertArrayEquals(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A), png.bytes)

        val text = ViewerBridge.decodeDataUrl("data:text/plain;charset=utf-8,hello%20world%21")
        assertNotNull(text)
        assertEquals("text/plain", text!!.mimeType)
        assertEquals("hello world!", text.bytes.toString(Charsets.UTF_8))

        val unicode = ViewerBridge.decodeDataUrl("data:text/plain;charset=utf-8,%D9%85%D8%B1%D8%AD%D8%A8%D8%A7")
        assertEquals("مرحبا", unicode!!.bytes.toString(Charsets.UTF_8))

        val raw = ViewerBridge.decodeDataUrl("data:,plain+plus")
        assertNull(raw?.mimeType)
        assertEquals("plain+plus", raw!!.bytes.toString(Charsets.UTF_8))

        assertNull(ViewerBridge.decodeDataUrl("https://example.com/a.png"))
        assertNull(ViewerBridge.decodeDataUrl("data:image/png;base64,not base64!"))
        assertNull(ViewerBridge.decodeDataUrl("data:text/plain,hello", maxChars = 10))
        assertNull(ViewerBridge.decodeDataUrl("data:text/plain,hello", maxBytes = 4))
        assertNull(ViewerBridge.decodeDataUrl("data:text/plain," + "x".repeat(100), maxChars = 20))
    }

    @Test
    fun `file names are reduced to safe leaves with an extension`() {
        assertEquals("secret.pdf", ViewerBridge.sanitizeFileName("../../secret.pdf", "application/pdf"))
        assertEquals("icon.png", ViewerBridge.sanitizeFileName("folder\\icon.png", "image/png"))
        assertEquals(".env", ViewerBridge.sanitizeFileName("/tmp/.env", "text/plain"))
        assertEquals("photo.png", ViewerBridge.sanitizeFileName("photo", "image/png"))
        assertEquals("file.bin", ViewerBridge.sanitizeFileName(null, "application/octet-stream"))
        assertEquals("file.bin", ViewerBridge.sanitizeFileName("..", "application/octet-stream"))
        assertFalse(ViewerBridge.sanitizeFileName("a\u0000b.txt", "text/plain").contains('\u0000'))
    }

    @Test
    fun `materialize writes text and data sources into a fresh session`() {
        val root = temporary.newFolder("sessions")
        val token = ViewerApk.newToken()
        val session = File(root, token).apply { mkdirs() }
        val text =
            ViewerBridge.materialize(
                session,
                token,
                "notes.txt",
                "text/plain",
                "text",
                "hello",
            ) as ViewerBridgeResult.Prepared
        assertEquals("notes.txt", text.displayName)
        assertEquals("text/plain", text.mimeType)
        assertEquals("hello", text.file.readText())
        assertEquals(session, text.sessionDir)

        val data =
            ViewerBridge.materialize(
                session,
                token,
                "qr.png",
                "image/png",
                "data",
                "data:image/png;base64,iVBORw0KGgo=",
            ) as ViewerBridgeResult.Prepared
        assertEquals("qr.png", data.displayName)
        assertEquals("image/png", data.mimeType)
        assertArrayEquals(
            byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A),
            data.file.readBytes(),
        )
    }

    @Test
    fun `materialize rejects hostile or oversized sources without touching the network`() {
        val root = temporary.newFolder("rejects")
        val token = ViewerApk.newToken()
        fun materialize(type: String?, value: String?, byteSize: Long? = null) =
            ViewerBridge.materialize(
                root,
                token,
                "file.pdf",
                "application/pdf",
                type,
                value,
                byteSize,
            )

        assertEquals(
            ViewerBridgeResult.Failed("invalid_url"),
            materialize("url", "file:///sdcard/secret.pdf"),
        )
        assertEquals(
            ViewerBridgeResult.Failed("credentials"),
            materialize("url", "https://user:pass@example.com/file.pdf"),
        )
        assertEquals(
            ViewerBridgeResult.Failed("invalid_source"),
            materialize("blob", "blob:https://localhost/123"),
        )
        assertEquals(
            ViewerBridgeResult.Failed("too_large"),
            materialize("url", "https://example.com/file.pdf", ViewerBridge.MAX_URL_BYTES + 1),
        )
        assertEquals(
            ViewerBridgeResult.Failed("too_large"),
            materialize("text", "x", ViewerBridge.MAX_TEXT_BYTES + 1L),
        )
        assertEquals(
            ViewerBridgeResult.Failed("invalid_data"),
            materialize("data", "data:image/png;base64,not base64!"),
        )
        assertEquals(
            ViewerBridgeResult.Failed("invalid_source"),
            ViewerBridge.materialize(File(root, "bad"), "NOT-A-TOKEN", "a.txt", "text/plain", "text", "a"),
        )
    }

    @Test
    fun `pending sessions stream chunks and become ready only after finish`() {
        val cache = temporary.newFolder("pending-cache")
        val pending =
            ViewerBridge.beginPending(cache, "voice.wav", "audio/wav", 5)
                ?: throw AssertionError("pending session")
        assertTrue(pending.file.exists())
        assertFalse(ViewerBridge.pendingReady(pending.token))
        assertTrue(ViewerBridge.appendPending(pending.token, "aGVs"))
        assertTrue(ViewerBridge.appendPending(pending.token, "bG8="))
        assertFalse(ViewerBridge.pendingReady(pending.token))
        assertTrue(ViewerBridge.markPendingReady(pending.token))
        assertTrue(ViewerBridge.pendingReady(pending.token))
        assertEquals("hello", pending.file.readText())

        val mismatch =
            ViewerBridge.beginPending(cache, "photo.png", "image/png", 10)
                ?: throw AssertionError("pending mismatch session")
        assertTrue(ViewerBridge.appendPending(mismatch.token, "AQID"))
        assertFalse(ViewerBridge.markPendingReady(mismatch.token))
        assertTrue(ViewerBridge.pendingFailed(mismatch.token))

        ViewerBridge.cleanupAll(cache)
        assertFalse(pending.file.exists())
        assertNull(ViewerBridge.pendingInfo(pending.token))
    }

    @Test
    fun `expired sessions are removed and cleanupAll clears the bridge cache`() {
        val cache = temporary.newFolder("cache")
        val old = ViewerBridge.createSession(cache)
        val fresh = ViewerBridge.createSession(cache)
        val now = System.currentTimeMillis()
        old.setLastModified(now - 2 * 24 * 60 * 60 * 1000L)
        fresh.setLastModified(now - 60_000L)
        ViewerBridge.cleanupExpired(cache, now = now)
        assertFalse(old.exists())
        assertTrue(fresh.exists())
        ViewerBridge.cleanupAll(cache)
        assertFalse(fresh.exists())
        assertFalse(File(cache, ViewerBridge.CACHE_DIR).exists())
    }
}
