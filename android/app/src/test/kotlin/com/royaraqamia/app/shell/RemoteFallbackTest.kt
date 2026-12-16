package com.royaraqamia.app.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The remote route's local needs-connection page (#2512, ADR-0284). */
class RemoteFallbackTest {
    @Test
    fun `a failed live-origin route maps to the local page with its target`() {
        assertEquals(
            "https://localhost/needs-connection.html" +
                "?target=https%3A%2F%2Froyaraqamia.com%2Fprivacy%3Ffrom%3Dapp%23top",
            RemoteFallback.pageUrlFor("https://royaraqamia.com/privacy?from=app#top"),
        )
    }

    @Test
    fun `only our live origin is mapped`() {
        assertNull(RemoteFallback.pageUrlFor(null))
        assertNull(RemoteFallback.pageUrlFor(""))
        assertNull(RemoteFallback.pageUrlFor("https://localhost/news/index.html"))
        assertNull(RemoteFallback.pageUrlFor("https://example.com/privacy"))
        assertNull(RemoteFallback.pageUrlFor("http://royaraqamia.com/privacy"))
        assertNull(RemoteFallback.pageUrlFor("https://user@royaraqamia.com/privacy"))
        assertNull(RemoteFallback.pageUrlFor("not a url"))
    }
}
