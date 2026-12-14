package com.royaraqamia.app.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The navigation origins the on-device diagnostics report reads (#2508). */
class NavigationLogTest {
    @Test
    fun `an origin drops the path, query and fragment`() {
        assertEquals(
            "https://royaraqamia.com",
            NavigationLog.originOf("https://royaraqamia.com/community/post?tab=1#top"),
        )
        assertEquals("https://localhost", NavigationLog.originOf("https://localhost/news/index.html"))
        assertNull(NavigationLog.originOf("about:blank"))
        assertNull(NavigationLog.originOf(""))
        assertNull(NavigationLog.originOf(null))
    }

    @Test
    fun `the log keeps each navigation in order and bounded`() {
        val origins =
            NavigationLog.append(
                listOf("https://localhost", "https://royaraqamia.com"),
                "https://localhost",
            )
        assertEquals(
            listOf("https://localhost", "https://royaraqamia.com", "https://localhost"),
            origins,
        )

        val bounded = NavigationLog.append(origins, "https://royaraqamia.com", limit = 2)
        assertEquals(listOf("https://localhost", "https://royaraqamia.com"), bounded)
    }

    @Test
    fun `the stored JSON round-trips and corrupt input reads empty`() {
        val origins = listOf("https://localhost", "https://royaraqamia.com")
        assertEquals(origins, NavigationLog.parse(NavigationLog.encode(origins)))
        assertEquals(emptyList<String>(), NavigationLog.parse("{not json"))
        assertEquals(emptyList<String>(), NavigationLog.parse(null))
    }
}
