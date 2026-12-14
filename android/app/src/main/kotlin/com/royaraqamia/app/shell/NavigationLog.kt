package com.royaraqamia.app.shell

import android.content.Context
import java.net.URI
import org.json.JSONArray

/**
 * The origin of each document navigation the shell has committed (#2508).
 *
 * The on-device diagnostics report has to name whether a navigation was the
 * bundle (`https://localhost`) or the live site (`https://royaraqamia.com`),
 * and only the shell sees every main-frame document across both origins. The
 * log therefore lives here, is bounded, and is never sent to the server: the
 * beacon's contract keeps its boolean `localOrigin` and names no hostname
 * (ADR-0284). The diagnostics document reads it through `RoyShellPerf`.
 */
object NavigationLog {
    const val PREFS = "roy_shell_navigation"
    const val KEY = "origins"
    const val LIMIT = 24

    /** The scheme, host and explicit port of a URL; null for internal or malformed URLs. */
    fun originOf(url: String?): String? {
        if (url.isNullOrBlank() || url.startsWith("about:")) return null
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host?.lowercase() ?: return null
            val port = if (uri.port >= 0) ":${uri.port}" else ""
            "$scheme://$host$port"
        } catch (_: Exception) {
            null
        }
    }

    /** Appends one navigation origin, dropping the oldest past the bound. */
    fun append(previous: List<String>, origin: String, limit: Int = LIMIT): List<String> {
        if (origin.isBlank()) return previous
        val next = ArrayList<String>(previous.size + 1)
        next.addAll(previous)
        next.add(origin)
        return if (next.size > limit) next.subList(next.size - limit, next.size).toList() else next
    }

    /** Parses the stored JSON array; corrupt or missing reads as empty. */
    fun parse(json: String?): List<String> {
        if (json.isNullOrBlank()) return emptyList()
        return try {
            val array = JSONArray(json)
            (0 until array.length()).mapNotNull { index ->
                array.optString(index, "").trim().takeIf { it.isNotEmpty() }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun encode(origins: List<String>): String {
        val array = JSONArray()
        for (origin in origins) array.put(origin)
        return array.toString()
    }

    /** Records the committed URL's origin, when it is a real document. */
    @JvmStatic
    fun record(context: Context, url: String?) {
        val origin = originOf(url) ?: return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val next = append(parse(prefs.getString(KEY, null)), origin)
        prefs.edit().putString(KEY, encode(next)).apply()
    }

    /** The stored log as the JSON array the diagnostics bridge hands to the page. */
    @JvmStatic
    fun read(context: Context): String {
        val stored = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        return encode(parse(stored))
    }
}
