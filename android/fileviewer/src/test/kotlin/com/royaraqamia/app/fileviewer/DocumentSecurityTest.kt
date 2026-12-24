package com.royaraqamia.app.fileviewer

import android.app.Application
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class DocumentSecurityTest {
    private val colors =
        DocumentSchemeColors(
            primary = 1,
            onPrimary = 2,
            primaryContainer = 3,
            onPrimaryContainer = 4,
            background = 5,
            onBackground = 6,
            surface = 7,
            onSurface = 8,
            surfaceVariant = 9,
            onSurfaceVariant = 10,
            error = 11,
            onError = 12,
            outline = 13,
        )

    @Test
    fun `range parser is bounded and applies RFC suffix rules`() {
        assertEquals(DocumentRange.Full, DocumentSecurity.parseRange(null, 100))
        assertEquals(DocumentRange.Full, DocumentSecurity.parseRange("bytes=0-9, 20-29", 100))
        assertEquals(DocumentRange.Partial(0, 9), DocumentSecurity.parseRange("bytes=0-9", 100))
        assertEquals(DocumentRange.Partial(90, 99), DocumentSecurity.parseRange("bytes=90-", 100))
        assertEquals(DocumentRange.Partial(90, 99), DocumentSecurity.parseRange("bytes=-10", 100))
        assertEquals(DocumentRange.Partial(0, 99), DocumentSecurity.parseRange("bytes=-500", 100))
        assertEquals(DocumentRange.Partial(99, 99), DocumentSecurity.parseRange("bytes=99-1000", 100))
        assertEquals(DocumentRange.Unsatisfiable, DocumentSecurity.parseRange("bytes=100-110", 100))
        assertEquals(DocumentRange.Unsatisfiable, DocumentSecurity.parseRange("bytes=5-2", 100))
        assertEquals(DocumentRange.Unsatisfiable, DocumentSecurity.parseRange("bytes=-0", 100))
        assertEquals(DocumentRange.Unsatisfiable, DocumentSecurity.parseRange("bytes=0-1", 0))
        assertEquals("bytes 10-19/100", DocumentSecurity.contentRange(DocumentRange.Partial(10, 19), 100))
    }

    @Test
    fun `virtual paths reject traversal and foreign tokens`() {
        val token = "abc123"
        assertEquals("assets/app.js", DocumentSecurity.assetPathFor("/$token/app/assets/app.js", token))
        assertNull(DocumentSecurity.assetPathFor("/other/app/assets/app.js", token))
        assertNull(DocumentSecurity.assetPathFor("/$token/app/../secret", token))
        assertNull(DocumentSecurity.safeRelativePath("../secret"))
        assertNull(DocumentSecurity.safeRelativePath("a/../b"))
        assertNull(DocumentSecurity.safeRelativePath("a\\b"))
        assertEquals("images/a.png", DocumentSecurity.safeRelativePath("images/a.png"))
        assertTrue(
            DocumentSecurity.isViewerUrl(
                "https://${DocumentViewerContract.HOST}/$token/app/index.html?mode=markdown",
                token,
            )
        )
        assertFalse(
            DocumentSecurity.isViewerUrl(
                "http://${DocumentViewerContract.HOST}/$token/app/index.html",
                token,
            )
        )
        assertFalse(
            DocumentSecurity.isViewerUrl(
                "https://${DocumentViewerContract.HOST}/${token}other/app/index.html",
                token,
            )
        )
        assertEquals("text/javascript", DocumentSecurity.mimeForAsset("assets/app.js"))
        assertEquals("font/woff2", DocumentSecurity.mimeForAsset("assets/font.woff2"))
        assertEquals("application/octet-stream", DocumentSecurity.cleanMime("bad type;evil"))
    }

    @Test
    fun `webview floor accepts 111 and rejects old or missing engines`() {
        assertTrue(DocumentSecurity.webViewSupported("111.0.5563.58"))
        assertTrue(DocumentSecurity.webViewSupported("126.0.6478.122"))
        assertFalse(DocumentSecurity.webViewSupported("110.0.5481.153"))
        assertFalse(DocumentSecurity.webViewSupported("not-a-version"))
        assertFalse(DocumentSecurity.webViewSupported(null))
    }

    @Test
    fun `contract validates content uris, kinds, colors and names`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val base =
            DocumentViewerContract.intent(
                context,
                "content://provider/doc/note.md",
                "../../secret/note.md",
                "text/markdown",
                "DOCUMENT",
                darkTheme = true,
                english = true,
                colors = colors,
            )
        val request = DocumentViewerContract.readRequest(base, "token123")
        assertNotNull(request)
        assertEquals("note.md", request!!.displayName)
        assertEquals(DocumentMode.MARKDOWN, request.mode)
        assertTrue(request.darkTheme)
        assertTrue(request.english)
        assertTrue(
            DocumentViewerContract.bootstrapUrl(request).startsWith(
                "https://${DocumentViewerContract.HOST}/token123/app/index.html?mode=markdown"
            )
        )
        assertFalse(DocumentViewerContract.isContentUri("file:///sdcard/note.md"))
        assertFalse(DocumentViewerContract.isContentUri("https://example.com/note.md"))
        assertFalse(DocumentViewerContract.isContentUri("content:///no-authority"))
        assertFalse(
            DocumentViewerContract.isContentUri("content://provider/with space")
        )
        assertNull(
            DocumentViewerContract.readRequest(
                Intent(base).putExtra(DocumentViewerContract.EXTRA_URI, "file:///x"),
                "token123",
            )
        )
        assertNull(
            DocumentViewerContract.readRequest(
                Intent(base).putExtra(DocumentViewerContract.EXTRA_KIND, "APK"),
                "token123",
            )
        )
        val withoutColors = Intent(base).apply { removeExtra(DocumentViewerContract.EXTRA_COLORS) }
        assertNull(DocumentViewerContract.readRequest(withoutColors, "token123"))
        assertEquals(DocumentMode.OFFICE, DocumentViewerContract.modeFor("report.docx", "", "OFFICE"))
        assertEquals(DocumentMode.PDF, DocumentViewerContract.modeFor("paper.pdf", "application/pdf", "PDF"))
        assertEquals(DocumentMode.SVG, DocumentViewerContract.modeFor("icon.svg", "text/plain", "DOCUMENT"))
        assertEquals(DocumentMode.HTML, DocumentViewerContract.modeFor("page.html", "", "DOCUMENT"))
        assertTrue(
            DocumentSecurity.maxDocumentBytes(DocumentMode.PDF) >
                DocumentSecurity.maxDocumentBytes(DocumentMode.MARKDOWN)
        )
    }

    @Test
    fun `html web bootstrap carries the per-file opt in`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val intent =
            DocumentViewerContract.intent(
                context,
                "content://provider/page.html",
                "page.html",
                "text/html",
                "DOCUMENT",
                false,
                false,
                colors,
            )
        val request = DocumentViewerContract.readRequest(intent, "tok")!!
        assertEquals(
            "https://${DocumentViewerContract.HOST}/tok/raw/document",
            DocumentViewerContract.bootstrapUrl(request, webMode = false),
        )
        assertEquals(
            "https://${DocumentViewerContract.HOST}/tok/raw/document?web=1",
            DocumentViewerContract.bootstrapUrl(request, webMode = true),
        )
    }

    @Test
    fun `remembered html choice lives under no-backup storage and clears`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        DocumentChoices.clearAll(context)
        val uri = "content://provider/page-${System.nanoTime()}.html"
        assertFalse(DocumentChoices.rememberedWebMode(context, uri))
        DocumentChoices.rememberWebChoice(context, uri, true)
        assertTrue(DocumentChoices.rememberedWebMode(context, uri))
        assertEquals(1, DocumentChoices.count(context))
        DocumentChoices.clearAll(context)
        assertEquals(0, DocumentChoices.count(context))
        assertFalse(DocumentChoices.rememberedWebMode(context, uri))
        DocumentChoices.rememberWebChoice(context, uri, true)
        DocumentChoices.rememberWebChoice(context, uri, false)
        assertFalse(DocumentChoices.rememberedWebMode(context, uri))
    }
}
