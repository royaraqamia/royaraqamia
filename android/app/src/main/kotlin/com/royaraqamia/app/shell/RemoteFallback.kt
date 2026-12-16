package com.royaraqamia.app.shell

import java.net.URI
import java.net.URLEncoder

/**
 * The local needs-connection page a failed remote route opens (#2512, ADR-0284).
 *
 * A remote route is a cross-origin document navigation to the live site. When
 * the radio is off that load fails before the site can paint anything, and
 * Capacitor's own `errorPath` is deliberately blank (ADR-0067's 2026-10-30
 * amendment). The shell instead answers a failed live-origin main frame with
 * `needs-connection.html` from the bundle, carrying the failed URL so the page's
 * retry returns to it.
 *
 * Only our own live origin is mapped here: a local document failure keeps
 * Capacitor's fallback, and a foreign URL is never wrapped into the local page.
 */
object RemoteFallback {
    const val LIVE_HOST = "royaraqamia.com"
    const val LIVE_ORIGIN = "https://$LIVE_HOST"
    const val BUNDLED_ORIGIN = "https://localhost"
    const val PAGE = "needs-connection.html"

    /** The local page address for a failed live-origin URL, or null when it is not one. */
    @JvmStatic
    fun pageUrlFor(failedUrl: String?): String? {
        if (failedUrl.isNullOrBlank()) return null
        val target =
            try {
                URI(failedUrl)
            } catch (_: Exception) {
                return null
            }
        if (!"https".equals(target.scheme, ignoreCase = true)) return null
        if (!LIVE_HOST.equals(target.host, ignoreCase = true)) return null
        if (!target.rawUserInfo.isNullOrEmpty()) return null
        val encoded = URLEncoder.encode(target.toString(), "UTF-8").replace("+", "%20")
        return "$BUNDLED_ORIGIN/$PAGE?target=$encoded"
    }
}
