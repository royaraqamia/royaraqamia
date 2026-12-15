package com.royaraqamia.app.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The shell's half of the bundle's route manifest (#2508). */
class BundledRoutesTest {
    private val manifest =
        """
        {
          "version": 1,
          "documents": [
            { "path": "/", "entry": "door" },
            { "path": "/diagnostics", "entry": "diagnostics" },
            { "path": "/news", "entry": "news" },
            { "path": "/chats", "entry": "chats" },
            { "path": "/chats/[id]", "entry": "chats-thread" },
            { "path": "/community", "entry": "community" },
            { "path": "/community/[slug]", "entry": "community-post" },
            { "path": "/quran/[surah]", "entry": "quran-surah" }
          ],
          "bundled": [
            { "pattern": "/", "draws": "/" },
            { "pattern": "/news", "draws": "/news" },
            { "pattern": "/chats", "draws": "/chats" },
            { "pattern": "/chats/[id]", "draws": "/chats/[id]" },
            { "pattern": "/community", "draws": "/community" },
            { "pattern": "/community/[slug]", "draws": "/community/[slug]" },
            { "pattern": "/quran/[surah]", "draws": "/quran/[surah]" },
            { "pattern": "/linksnap", "draws": "/" },
            { "pattern": "/account", "draws": "/account" }
          ]
        }
        """.trimIndent()

    private val routes = BundledRoutes.fromManifest(manifest)

    @Test
    fun `a built static route opens its bundled document`() {
        assertEquals(
            "https://localhost/news/index.html",
            routes.bundleUrlFor("/news", "", "https://localhost"),
        )
        assertEquals(
            "https://localhost/news/index.html?date=2026-12-14",
            routes.bundleUrlFor("/news", "?date=2026-12-14", "https://localhost"),
        )
    }

    @Test
    fun `a dynamic route carries the real path in __route`() {
        assertEquals(
            "https://localhost/quran/[surah]/index.html?__route=%2Fquran%2F2",
            routes.bundleUrlFor("/quran/2", "", "https://localhost"),
        )
        assertEquals(
            "https://localhost/quran/[surah]/index.html?__route=%2Fquran%2F2&tafsir=5",
            routes.bundleUrlFor("/quran/2", "?tafsir=5", "https://localhost"),
        )
    }

    @Test
    fun `a tab opens on the door and the door itself keeps its query`() {
        assertEquals(
            "https://localhost/index.html?tab=%2Flinksnap",
            routes.bundleUrlFor("/linksnap", "", "https://localhost"),
        )
        assertEquals(
            "https://localhost/index.html?tab=/quran",
            routes.bundleUrlFor("/", "?tab=/quran", "https://localhost"),
        )
    }

    @Test
    fun `a route whose document this build did not emit stays remote`() {
        assertNull(routes.match("/account"))
        assertNull(routes.bundleUrlFor("/account", "", "https://localhost"))
        assertNull(routes.match("/privacy"))
    }

    @Test
    fun `an asset or document address is not remapped as a clean route`() {
        assertNull(routes.bundleUrlFor("/news/index.html", "", "https://localhost"))
        assertNull(routes.bundleUrlFor("/news/assets/index.js", "", "https://localhost"))
        assertNull(routes.match("/chats/index.html"))
        assertNull(routes.bundleUrlFor("/chats/index.html", "", "https://localhost"))
        assertNull(routes.match("/community/index.html"))
        assertNull(routes.bundleUrlFor("/community/index.html", "", "https://localhost"))
        assertEquals(
            "https://localhost/chats/index.html",
            routes.bundleUrlFor("/chats", "", "https://localhost"),
        )
        assertEquals(
            "https://localhost/chats/[id]/index.html?__route=%2Fchats%2Fabc",
            routes.bundleUrlFor("/chats/abc", "", "https://localhost"),
        )
    }

    @Test
    fun `a built instrument document maps to its own address`() {
        assertEquals(
            "https://localhost/diagnostics/index.html",
            routes.documentUrlFor("/diagnostics", "", "https://localhost"),
        )
        assertNull(routes.documentUrlFor("/account", "", "https://localhost"))
    }

    @Test
    fun `a malformed manifest owns no route rather than guessing`() {
        val broken = BundledRoutes.fromManifest("{not json")
        assertNull(broken.match("/news"))
    }
}
