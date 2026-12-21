package com.royaraqamia.app.viewer

import java.io.ByteArrayInputStream
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ViewerOfflineShelfTest {
    @get:Rule
    val temporary = TemporaryFolder()

    @Test
    fun `shelf saves bounded copies without storing a source url`() {
        val dir = temporary.newFolder("shelf")
        val shelf = ViewerOfflineShelf(dir)
        val saved =
            shelf.saveStream(
                ByteArrayInputStream("hello".toByteArray()),
                displayName = "guide.pdf",
                mimeType = "application/pdf",
                host = "example.com",
                kind = ViewerKind.PDF,
                now = 42L,
            ) as ViewerShelfSave.Saved
        val entry = saved.entry
        assertEquals("guide.pdf", entry.displayName)
        assertEquals("example.com", entry.host)
        assertEquals(5L, entry.sizeBytes)
        assertEquals(ViewerKind.PDF, entry.kind)
        assertEquals(42L, entry.savedAt)
        assertTrue(File(File(dir, "files"), entry.fileName).isFile)
        assertEquals(listOf(entry), shelf.entries())
        assertEquals(5L, shelf.totalBytes())
        assertEquals(ViewerOfflineShelf.QUOTA_BYTES, shelf.state().quotaBytes)
        val index = File(dir, "index.json").readText()
        assertTrue(index.contains("example.com"))
        assertFalse(index.contains("https://"))
        assertFalse(index.contains("content://"))
        assertFalse(index.contains("token"))
    }

    @Test
    fun `quota ceiling refuses an oversized copy and leaves no file`() {
        val shelf = ViewerOfflineShelf(temporary.newFolder("quota"))
        val failed =
            shelf.saveStream(
                ByteArrayInputStream(ByteArray(8)),
                displayName = "big.mp4",
                mimeType = "video/mp4",
                host = "example.com",
                kind = ViewerKind.VIDEO,
                maxBytes = 4L,
            )
        assertEquals(ViewerShelfSave.Failed(ViewerShelfError.QUOTA), failed)
        assertTrue(shelf.entries().isEmpty())
        assertEquals(0L, shelf.totalBytes())
        assertTrue(File(shelfDir(shelf), "files").listFiles().orEmpty().isEmpty())
    }

    @Test
    fun `delete removes one copy and clear removes the shelf`() {
        val shelf = ViewerOfflineShelf(temporary.newFolder("delete"))
        val first =
            (shelf.saveFile(
                temporary.newFile("a.txt").apply { writeText("a") },
                "a.txt",
                "text/plain",
                "one.example",
                ViewerKind.TEXT,
            ) as ViewerShelfSave.Saved).entry
        val second =
            (shelf.saveFile(
                temporary.newFile("b.txt").apply { writeText("bb") },
                "b.txt",
                "text/plain",
                "two.example",
                ViewerKind.TEXT,
            ) as ViewerShelfSave.Saved).entry
        assertTrue(shelf.delete(first.id))
        assertEquals(listOf(second), shelf.entries())
        assertFalse(File(File(shelfDir(shelf), "files"), first.fileName).exists())
        assertFalse(shelf.delete(first.id))
        assertFalse(shelf.delete("../../escape"))
        shelf.clear()
        assertTrue(shelf.entries().isEmpty())
        assertFalse(File(shelfDir(shelf), "index.json").exists())
    }

    @Test
    fun `entry limit and corrupt index fail closed`() {
        val shelf = ViewerOfflineShelf(temporary.newFolder("limit"))
        for (index in 0 until ViewerOfflineShelf.MAX_ENTRIES) {
            assertTrue(
                shelf.saveStream(
                    ByteArrayInputStream(ByteArray(0)),
                    "f$index.txt",
                    "text/plain",
                    "example.com",
                    ViewerKind.TEXT,
                ) is ViewerShelfSave.Saved
            )
        }
        assertEquals(
            ViewerShelfSave.Failed(ViewerShelfError.LIMIT),
            shelf.saveStream(
                ByteArrayInputStream(ByteArray(0)),
                "overflow.txt",
                "text/plain",
                "example.com",
                ViewerKind.TEXT,
            ),
        )

        val corruptDir = temporary.newFolder("corrupt")
        File(corruptDir, "index.json").writeText("{broken")
        assertTrue(ViewerOfflineShelf(corruptDir).entries().isEmpty())
    }

    @Test
    fun `cache accounting touches only viewer temp directories`() {
        val cache = temporary.newFolder("cache")
        val apk = File(cache, "viewer-apk/token/0.apk").apply {
            parentFile?.mkdirs()
            writeBytes(ByteArray(10))
        }
        val remote = File(cache, "viewer-remote/token/a.bin").apply {
            parentFile?.mkdirs()
            writeBytes(ByteArray(5))
        }
        val unrelated = File(cache, "other/keep.bin").apply {
            parentFile?.mkdirs()
            writeBytes(ByteArray(7))
        }
        assertEquals(15L, ViewerCache.bytes(cache))
        assertEquals(15L, ViewerCache.clear(cache))
        assertFalse(apk.exists())
        assertFalse(remote.exists())
        assertTrue(unrelated.exists())
        assertEquals(0L, ViewerCache.bytes(cache))
    }

    private fun shelfDir(shelf: ViewerOfflineShelf): File =
        ViewerOfflineShelf::class.java.getDeclaredField("directory").let {
            it.isAccessible = true
            it.get(shelf) as File
        }
}
