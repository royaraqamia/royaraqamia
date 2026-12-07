package com.royaraqamia.app.chats

import com.royaraqamia.app.shell.Routes

/**
 * The routes the chats surface answers (#819).
 *
 * `/chats/<id>` is the site's thread route, and the id is one segment: the same
 * grammar the shell already applies to `/community/<slug>` and `/u/<username>`.
 * `/chats/new` is the site's new-conversation screen, which the app draws itself
 * (#934), so it is deliberately *not* a thread. `/chats` itself is the list, a
 * primary destination since ADR-0244 — it is a tab, not a thread.
 */
object ChatRoutes {
    private val pattern = Regex("^/chats/([^/]+)$")

    /** The conversation a route names, or null when it is not a thread. */
    fun idOf(route: String?): String? {
        val normalized = Routes.normalize(route)
        val raw = pattern.matchEntire(normalized)?.groupValues?.getOrNull(1) ?: return null
        val id = decode(raw).trim()
        if (id.isEmpty() || id == NEW_SEGMENT) return null
        return id
    }

    /** Whether [route] is one thread's screen. */
    fun matches(route: String?): Boolean = idOf(route) != null

    /** The route a row carries for [conversationId]. */
    fun threadOf(conversationId: String): String = "/chats/" + encode(conversationId)

    private const val NEW_SEGMENT = "new"

    private fun decode(value: String): String =
        runCatching { java.net.URLDecoder.decode(value, "UTF-8") }.getOrElse { value }

    private fun encode(value: String): String =
        runCatching { java.net.URLEncoder.encode(value, "UTF-8") }.getOrElse { value }
}
