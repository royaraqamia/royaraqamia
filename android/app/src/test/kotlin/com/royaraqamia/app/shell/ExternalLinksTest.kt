package com.royaraqamia.app.shell

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Off-site web links leave the document WebView for a Custom Tab. */
class ExternalLinksTest {
    @Test
    fun `foreign http and https links open in a Custom Tab`() {
        assertTrue(ExternalLinks.opensInCustomTab("https://example.com/article"))
        assertTrue(ExternalLinks.opensInCustomTab("http://example.com"))
        assertTrue(ExternalLinks.opensInCustomTab("https://wa.me/971500000000"))
        assertTrue(ExternalLinks.opensInCustomTab("https://www.google.com/maps/search/?api=1&query=1,2"))
    }

    @Test
    fun `our own site and bundled document stay in the WebView`() {
        assertFalse(ExternalLinks.opensInCustomTab("https://royaraqamia.com/community"))
        assertFalse(ExternalLinks.opensInCustomTab("https://www.royaraqamia.com/community"))
        assertFalse(ExternalLinks.opensInCustomTab("https://audio.royaraqamia.com/ar.alafasy/index.json"))
        assertFalse(ExternalLinks.opensInCustomTab("https://localhost/index.html"))
    }

    @Test
    fun `a look-alike host is still off-site`() {
        assertTrue(ExternalLinks.opensInCustomTab("https://royaraqamia.com.example/article"))
        assertTrue(ExternalLinks.opensInCustomTab("https://notroyaraqamia.com/article"))
    }

    @Test
    fun `non-web schemes and malformed urls keep their existing path`() {
        assertFalse(ExternalLinks.opensInCustomTab("mailto:contact@royaraqamia.com"))
        assertFalse(ExternalLinks.opensInCustomTab("tel:+971500000000"))
        assertFalse(ExternalLinks.opensInCustomTab("geo:33.51381,36.27653"))
        assertFalse(ExternalLinks.opensInCustomTab("royar://auth/callback"))
        assertFalse(ExternalLinks.opensInCustomTab("about:blank"))
        assertFalse(ExternalLinks.opensInCustomTab(""))
        assertFalse(ExternalLinks.opensInCustomTab(null))
    }
}
