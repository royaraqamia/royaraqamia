package com.royaraqamia.app.shell

import java.net.URI

/**
 * Which links the app's WebView hands to the system browser as a Custom Tab.
 *
 * Our own origins stay in the document WebView: the bundled shell and the live
 * site, including every `*.royaraqamia.com` host `allowNavigation` trusts. Any
 * other http(s) link is off-site and belongs in a Custom Tab over the app, never
 * in the WebView that holds our cookies and native bridges. Non-web schemes
 * (`mailto:`, `tel:`, `geo:`, `intent:`) are left to Capacitor so Android can
 * open the app that answers them.
 */
object ExternalLinks {
    private const val LIVE_HOST = "royaraqamia.com"
    private const val BUNDLED_HOST = "localhost"

    @JvmStatic
    fun opensInCustomTab(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri =
            try {
                URI(url)
            } catch (_: Exception) {
                return false
            }
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false
        val host = uri.host?.lowercase() ?: return false
        if (host == BUNDLED_HOST) return false
        if (host == LIVE_HOST || host.endsWith(".$LIVE_HOST")) return false
        return true
    }
}
