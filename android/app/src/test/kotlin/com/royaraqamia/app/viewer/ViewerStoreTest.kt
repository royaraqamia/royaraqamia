package com.royaraqamia.app.viewer

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ViewerStoreTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private fun file(
        uri: String,
        name: String,
        kind: ViewerKind = ViewerKind.TEXT,
    ) = ViewerFile(
        uri = uri,
        displayName = name,
        mimeType = "text/plain",
        sizeBytes = 12,
        lastModified = null,
        kind = kind,
    )

    @Test
    fun `settings default and survive a new store instance`() {
        val directory = temporary.newFolder("viewer")
        val store = ViewerStore(directory)
        assertEquals(ViewerSettings(), store.loadSettings())

        val chosen = ViewerSettings(ViewerLanguage.ENGLISH, ViewerThemeMode.LIGHT)
        store.saveSettings(chosen)
        assertEquals(chosen, ViewerStore(directory).loadSettings())
    }

    @Test
    fun `recents are newest first, deduplicated and capped`() {
        val store = ViewerStore(temporary.newFolder("recents"))
        for (index in 0 until ViewerStore.MAX_RECENTS + 5) {
            store.recordRecent(file("content://p/$index", "file-$index.txt"), now = index.toLong())
        }
        assertEquals(ViewerStore.MAX_RECENTS, store.recents().size)
        assertEquals(
            ViewerStore.uriHash("content://p/${ViewerStore.MAX_RECENTS + 4}"),
            store.recents().first().uriHash,
        )
        val identity = ViewerStore.uriHash("content://p/10")
        assertTrue(identity.length == 64 && identity.all { it in "0123456789abcdef" })

        store.recordRecent(file("content://p/10", "file-10.txt"), now = 999L)
        assertEquals(identity, store.recents().first().uriHash)
        assertEquals(999L, store.recents().first().lastOpenedAt)
        assertEquals(1, store.recents().count { it.uriHash == identity })
    }

    @Test
    fun `sensitive and excluded kinds never enter recents`() {
        val store = ViewerStore(temporary.newFolder("sensitive"))
        store.recordRecent(file("content://p/env", ".env", ViewerKind.ENV))
        store.recordRecent(file("content://p/secret", ".env.local", ViewerKind.TEXT))
        store.recordRecent(file("content://p/key", "server.pem", ViewerKind.TEXT))
        store.recordRecent(file("content://p/apk", "app.apk", ViewerKind.APK))
        store.recordRecent(file("content://p/key2", "id_rsa", ViewerKind.TEXT))
        assertTrue(store.recents().isEmpty())

        store.recordRecent(file("content://p/notes", "notes.txt"))
        store.recordRecent(file("content://p/photo", "photo.png", ViewerKind.IMAGE))
        assertEquals(
            listOf(
                ViewerStore.uriHash("content://p/photo"),
                ViewerStore.uriHash("content://p/notes"),
            ),
            store.recents().map { it.uriHash },
        )
    }

    @Test
    fun `the recent store never keeps the raw content uri`() {
        val directory = temporary.newFolder("hashed")
        val store = ViewerStore(directory)
        store.recordRecent(file("content://private.provider/document/.env.local", ".env.local"))
        store.recordRecent(file("content://private.provider/document/notes", "notes.txt"))
        val saved = File(directory, "recents.json").readText()
        assertFalse(saved.contains("private.provider"))
        assertFalse(saved.contains("content://"))
        assertEquals(listOf("notes.txt"), store.recents().map { it.displayName })
    }

    @Test
    fun `resume rows are bounded, hashed and cleared with recents`() {
        val directory = temporary.newFolder("resume")
        val store = ViewerStore(directory)
        for (index in 0 until ViewerStore.MAX_RESUME + 5) {
            store.saveResume("content://p/media/$index", (index + 1) * 1000L, 60_000L, now = index.toLong())
        }
        assertEquals(ViewerStore.MAX_RESUME, store.resumeEntries().size)
        assertEquals(
            (ViewerStore.MAX_RESUME + 5) * 1000L,
            store.resumeFor("content://p/media/${ViewerStore.MAX_RESUME + 4}"),
        )
        assertFalse(File(directory, "resume.json").readText().contains("content://"))
        store.saveResume("content://p/media/10", 0L, 60_000L)
        assertEquals(0L, store.resumeFor("content://p/media/10"))
        store.saveResume("content://p/media/notes", 12_000L, 60_000L)
        store.clearRecents()
        assertEquals(0L, store.resumeFor("content://p/media/notes"))
        assertTrue(store.resumeEntries().isEmpty())
    }

    @Test
    fun `clear removes recents but keeps settings`() {
        val store = ViewerStore(temporary.newFolder("clear"))
        store.saveSettings(ViewerSettings(ViewerLanguage.ARABIC, ViewerThemeMode.DARK))
        store.recordRecent(file("content://p/notes", "notes.txt"))
        store.clearRecents()
        assertTrue(store.recents().isEmpty())
        assertEquals(
            ViewerSettings(ViewerLanguage.ARABIC, ViewerThemeMode.DARK),
            store.loadSettings(),
        )
    }

    @Test
    fun `corrupt files fall back instead of breaking the viewer`() {
        val directory = temporary.newFolder("corrupt")
        File(directory, "settings.json").writeText("{broken")
        File(directory, "recents.json").writeText("[not json")
        val store = ViewerStore(directory)
        assertEquals(ViewerSettings(), store.loadSettings())
        assertTrue(store.recents().isEmpty())
    }

    @Test
    fun `folder grant is stored, replaced and cleared`() {
        val directory = temporary.newFolder("folder")
        val store = ViewerStore(directory)
        assertEquals(null, store.folderGrant())
        assertEquals(null, store.saveFolderGrant("content://p/tree/root"))
        assertEquals("content://p/tree/root", store.folderGrant())
        assertEquals("content://p/tree/root", store.saveFolderGrant("content://p/tree/next"))
        assertEquals("content://p/tree/next", store.folderGrant())
        assertEquals("content://p/tree/next", store.clearFolderGrant())
        assertEquals(null, store.folderGrant())
        File(directory, "folder.json").writeText("{\"uri\":\"file:///bad\"}")
        assertEquals(null, store.folderGrant())
        File(directory, "folder.json").writeText("{broken")
        assertEquals(null, store.folderGrant())
    }

    @Test
    fun `sensitive-name rule covers credentials and apk names`() {
        assertTrue(ViewerStore.isSensitiveName(".env", ViewerKind.TEXT))
        assertTrue(ViewerStore.isSensitiveName(".env.local", ViewerKind.TEXT))
        assertTrue(ViewerStore.isSensitiveName("config.env", ViewerKind.TEXT))
        assertTrue(ViewerStore.isSensitiveName("id_ed25519", ViewerKind.TEXT))
        assertTrue(ViewerStore.isSensitiveName("app.jks", ViewerKind.TEXT))
        assertFalse(ViewerStore.isSensitiveName("notes.txt", ViewerKind.TEXT))
        assertFalse(ViewerStore.isSensitiveName("photo.png", ViewerKind.IMAGE))
    }
}
