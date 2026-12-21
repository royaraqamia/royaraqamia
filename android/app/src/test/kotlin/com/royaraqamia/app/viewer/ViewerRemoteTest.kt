package com.royaraqamia.app.viewer

import java.io.ByteArrayInputStream
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ViewerRemoteTest {
    @get:Rule
    val temporary = TemporaryFolder()

    @Test
    fun `http and https links keep a visible host and cleaned name`() {
        val target = ViewerRemote.parse("https://Example.com:8443/docs/guide%20one.pdf?token=secret#p2")
        assertNotNull(target)
        assertEquals("example.com", target!!.host)
        assertEquals("guide one.pdf", target.displayName)
        assertEquals("application/pdf", target.mimeHint)
        assertFalse(target.url.startsWith("file:"))
        assertEquals("example.org", ViewerRemote.parse("http://example.org/a/b.png?x=1")!!.host)
    }

    @Test
    fun `non-http schemes, credentials and malformed links are refused`() {
        assertEquals(
            ViewerRemoteError.INVALID,
            (ViewerRemote.parseDetailed("file:///sdcard/a.pdf") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertEquals(
            ViewerRemoteError.INVALID,
            (ViewerRemote.parseDetailed("content://provider/a.pdf") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertEquals(
            ViewerRemoteError.INVALID,
            (ViewerRemote.parseDetailed("javascript:alert(1)") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertEquals(
            ViewerRemoteError.CREDENTIALS,
            (ViewerRemote.parseDetailed("https://user:pass@example.com/a.pdf") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertEquals(
            ViewerRemoteError.INVALID,
            (ViewerRemote.parseDetailed("https://example.com/a b.pdf") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertEquals(
            ViewerRemoteError.INVALID,
            (ViewerRemote.parseDetailed("https:///missing-host.pdf") as ViewerRemote.ParseResult.Invalid).reason,
        )
        assertNull(ViewerRemote.parse(""))
    }

    @Test
    fun `redirects resolve safely and refuse non-http or downgrade destinations`() {
        val relative =
            ViewerRemote.resolveRedirect("https://example.com/a/page.html", "../b/file.pdf")
        assertNotNull(relative)
        assertEquals("example.com", relative!!.host)
        assertEquals("file.pdf", relative.displayName)
        assertNull(ViewerRemote.resolveRedirect("https://example.com/a", "file:///etc/passwd"))
        assertNull(ViewerRemote.resolveRedirect("https://example.com/a", "content://provider/x"))
        assertNull(ViewerRemote.resolveRedirect("https://example.com/a", "http://example.com/b"))
        assertNull(ViewerRemote.resolveRedirect("https://example.com/a", null))
        assertNull(ViewerRemote.resolveRedirect("https://example.com/a", "https://user:pw@example.com/b"))
        assertEquals(
            "other.example",
            ViewerRemote.resolveRedirect("https://example.com/a", "https://other.example/b")!!.host,
        )
    }

    @Test
    fun `extension and mime helpers cover common document classes`() {
        assertEquals("html", ViewerRemote.extensionFor("page", "text/html"))
        assertEquals("png", ViewerRemote.extensionFor("photo.png", "application/octet-stream"))
        assertEquals("env", ViewerRemote.extensionFor(".env", ""))
        assertEquals("txt", ViewerRemote.extensionFor("readme", "text/plain"))
        assertEquals("bin", ViewerRemote.extensionFor("blob", "application/octet-stream"))
        assertEquals("text/html", ViewerRemote.normalizeMime("Text/HTML; charset=utf-8"))
        assertNull(ViewerRemote.normalizeMime("bad mime"))
        assertEquals("image/png", ViewerRemote.mimeForName("x.png"))
        assertEquals("application/pdf", ViewerRemote.mimeForName("x.pdf"))
        assertEquals("text/markdown", ViewerRemote.mimeForName("notes.md"))
    }

    @Test
    fun `bounded copy stops at the ceiling and removes the partial file`() {
        val dir = temporary.newFolder("copy")
        val ok = File(dir, "ok.bin")
        assertEquals(5L, ViewerRemote.copyBounded(ByteArrayInputStream(ByteArray(5)), ok, 5))
        assertEquals(5L, ok.length())

        val tooBig = File(dir, "big.bin")
        assertNull(ViewerRemote.copyBounded(ByteArrayInputStream(ByteArray(6)), tooBig, 5))
        assertFalse(tooBig.exists())
    }

    @Test
    fun `remote cache sessions are cleaned by token and expiry`() {
        val cache = temporary.newFolder("cache")
        val session = ViewerRemoteCache.createSession(cache)
        val old = ViewerRemoteCache.createSession(cache)
        val now = System.currentTimeMillis()
        old.setLastModified(now - 2 * 24 * 60 * 60 * 1000L)
        session.setLastModified(now - 60_000L)
        ViewerRemoteCache.cleanupExpired(cache, now = now)
        assertFalse(old.exists())
        assertTrue(session.exists())
        ViewerRemoteCache.cleanupSession(session)
        assertFalse(session.exists())
    }
}
