package com.royaraqamia.app.viewer

import org.junit.Assert.assertEquals
import org.junit.Test

class ViewerFormatTest {
    private fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }
    private val text = "hello=world".toByteArray()
    private val png = bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0)
    private val jpeg = bytes(0xFF, 0xD8, 0xFF, 0xE0)
    private val gif = "GIF89a".toByteArray()
    private val webp = "RIFF1234WEBP".toByteArray()
    private val bmp = "BM1234".toByteArray()
    private val tiff = bytes(0x49, 0x49, 0x2A, 0x00)
    private val avif = "0000ftypavif".toByteArray()
    private val pdf = "%PDF-1.7".toByteArray()

    @Test
    fun `signature wins over a text name and mime`() {
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("note.txt", "text/plain", png))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("scan", "application/octet-stream", jpeg))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("anim.bin", null, gif))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("photo.webp", null, webp))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("photo.bmp", null, bmp))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("photo.tiff", null, tiff))
        assertEquals(ViewerKind.IMAGE, ViewerFormat.classify("photo.avif", null, avif))
    }

    @Test
    fun `an image extension with non-image bytes is not sent to an image decoder`() {
        assertEquals(ViewerKind.UNKNOWN, ViewerFormat.classify("photo.png", "image/png", text))
        assertEquals(ViewerKind.UNKNOWN, ViewerFormat.classify("photo.jpg", "image/jpeg", ByteArray(0)))
    }

    @Test
    fun `env names and their secrets are classified before ordinary text`() {
        for (name in listOf(".env", ".env.local", ".env.production", "config/.env", "ENV")) {
            assertEquals(name, ViewerKind.ENV, ViewerFormat.classify(name, "text/plain", text))
        }
        assertEquals(ViewerKind.TEXT, ViewerFormat.classify("environment.txt", "text/plain", text))
        assertEquals(
            ViewerKind.UNKNOWN,
            ViewerFormat.classify(".env", "application/octet-stream", bytes(0x41, 0x00, 0x42)),
        )
    }

    @Test
    fun `documents and future classes are recognised without rendering them yet`() {
        assertEquals(ViewerKind.PDF, ViewerFormat.classify("paper.pdf", null, pdf))
        assertEquals(ViewerKind.DOCUMENT, ViewerFormat.classify("page.html", "text/html", "<p>hi</p>".toByteArray()))
        assertEquals(ViewerKind.DOCUMENT, ViewerFormat.classify("README.md", "text/markdown", "# Hi".toByteArray()))
        assertEquals(ViewerKind.DOCUMENT, ViewerFormat.classify("icon.svg", "image/svg+xml", "<svg/>".toByteArray()))
        assertEquals(
            ViewerKind.OFFICE,
            ViewerFormat.classify(
                "report.docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "PK".toByteArray(),
            ),
        )
        assertEquals(ViewerKind.AUDIO, ViewerFormat.classify("clip.mp3", "audio/mpeg", text))
        assertEquals(ViewerKind.VIDEO, ViewerFormat.classify("clip.mp4", "video/mp4", text))
        assertEquals(ViewerKind.AUDIO, ViewerFormat.classify("clip.mp3", "audio/mpeg", bytes(0x49, 0x44, 0x33, 0x04, 0x00)))
        assertEquals(ViewerKind.VIDEO, ViewerFormat.classify("clip.mp4", "video/mp4", bytes(0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70)))
        assertEquals(ViewerKind.PDF, ViewerFormat.classify("scan", "application/pdf", pdf))
        assertEquals(
            ViewerKind.APK,
            ViewerFormat.classify("app.apk", "application/vnd.android.package-archive", text),
        )
    }

    @Test
    fun `plain text and code extensions are text when the bytes are textual`() {
        for (name in listOf("notes.txt", "main.kt", "data.json", "settings.yml", "run.sh")) {
            assertEquals(name, ViewerKind.TEXT, ViewerFormat.classify(name, null, text))
        }
        assertEquals(ViewerKind.TEXT, ViewerFormat.classify("unknown", "text/plain", text))
        assertEquals(ViewerKind.UNKNOWN, ViewerFormat.classify("unknown", null, bytes(1, 2, 3)))
        assertEquals(
            ViewerKind.UNKNOWN,
            ViewerFormat.classify("fake.txt", "text/plain", bytes(0x41, 0x01, 0x42)),
        )
        assertEquals(
            ViewerKind.TEXT,
            ViewerFormat.classify("notes.txt", "text/plain", "line\tone\r\n".toByteArray()),
        )
        assertEquals(ViewerKind.UNKNOWN, ViewerFormat.classify("data.bin", null, bytes(0, 1, 2)))
    }

    @Test
    fun `phase one renders only image, text and env`() {
        assertEquals(true, ViewerKind.IMAGE.renderedInPhaseOne)
        assertEquals(true, ViewerKind.TEXT.renderedInPhaseOne)
        assertEquals(true, ViewerKind.ENV.renderedInPhaseOne)
        assertEquals(false, ViewerKind.PDF.renderedInPhaseOne)
        assertEquals(false, ViewerKind.DOCUMENT.renderedInPhaseOne)
        assertEquals(false, ViewerKind.UNKNOWN.renderedInPhaseOne)
        assertEquals(true, ViewerKind.PDF.renderedNatively)
        assertEquals(true, ViewerKind.AUDIO.renderedNatively)
        assertEquals(true, ViewerKind.VIDEO.renderedNatively)
        assertEquals(false, ViewerKind.UNKNOWN.renderedNatively)
    }
}
