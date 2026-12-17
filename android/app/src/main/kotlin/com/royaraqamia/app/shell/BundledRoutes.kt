package com.royaraqamia.app.shell

import android.content.Context
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.ShellBundleStore
import java.io.File
import org.json.JSONException
import org.json.JSONObject

/**
 * The bundled routes this APK carries, for the shell's deep-link split (#2508).
 *
 * `app-native/routes.json` is the one route list: `native:build` copies it into
 * `capacitor-web/` and the shell reads the same path at runtime. A route whose
 * document is not in the manifest is not owned by this build — phase 5's
 * account routes stay remote until their documents exist — so the match here
 * mirrors `app-native/route-table.ts`:
 *
 * - a pattern matches exactly first, then by segments (`[name]` matches one
 *   non-empty segment);
 * - a route is bundled only when one of the build's `documents` answers its
 *   `draws` path;
 * - the URL is the document's own address on `https://localhost`, with
 *   `?__route=` when the directory cannot name a dynamic route and
 *   `?tab=` for a tab drawn by the door.
 */
class BundledRoutes private constructor(
    private val routes: List<Route>,
    private val documents: List<String>,
) {
    data class Route(val pattern: String, val draws: String)

    /**
     * The bundled route a pathname names, exact first and dynamic second.
     *
     * A document or asset address is never a clean route: `/chats/index.html`
     * must not match the sibling `/chats/[id]` pattern with `index.html` as
     * the id.
     */
    fun match(pathname: String): Route? {
        val path = pathname.split('/').filter { it.isNotEmpty() }
        if (path.lastOrNull()?.contains('.') == true) return null
        routes.firstOrNull { it.pattern == pathname || (path.isEmpty() && it.pattern == "/") }?.let {
            return it
        }

        return routes.firstOrNull { route ->
            val pattern = route.pattern.split('/').filter { it.isNotEmpty() }
            pattern.size == path.size &&
                pattern.indices.all { index ->
                    val segment = pattern[index]
                    if (segment.startsWith("[") && segment.endsWith("]")) {
                        path[index].isNotEmpty()
                    } else {
                        segment == path[index]
                    }
                }
        }
    }

    /**
     * Where an owned path opens inside the bundle, or null when this build does
     * not hold its document.
     *
     * This is `bundleUrlFor` in `app-native/route-table.ts` written for the
     * shell: the same document addresses, the same `?__route=` for dynamic
     * routes and the same `?tab=` for the door's tabs.
     */
    fun bundleUrlFor(pathname: String, search: String = "", origin: String): String? {
        val route = match(pathname) ?: return null

        if (route.pattern == "/") {
            return "$origin/index.html$search"
        }

        // A tab is the door's query address; every other bundled route is the
        // shell document carrying the real path in `__route` (ADR-0287).
        if (route.draws == "/") {
            val extra = search.removePrefix("?")
            val query = "tab=${encodeComponent(route.pattern)}" +
                if (extra.isEmpty()) "" else "&$extra"
            return "$origin/index.html?$query"
        }

        val extra = search.removePrefix("?")
        val routeParameter = "__route=${encodeComponent(pathname)}"
        val query = if (extra.isEmpty()) routeParameter else "$routeParameter&$extra"
        return "$origin/index.html?$query"
    }

    /**
     * A built document's own address, including the instrument at
     * `/diagnostics` that is not a member route (#2504). Null when no document
     * answers the path.
     */
    fun documentUrlFor(pathname: String, search: String = "", origin: String): String? {
        if (pathname == "/" || !documents.contains(pathname)) return null
        val directory = pathname.trim('/')
        return "$origin/$directory/index.html$search"
    }

    companion object {
        /** Where Capacitor serves the bundled documents (ADR-0281). */
        const val ORIGIN = "https://localhost"

        /** The manifest `cap sync` places under the APK's public assets. */
        private const val ASSET = "public/routes.json"

        private const val HEX = "0123456789ABCDEF"

        /** The routes whose document this build emitted; malformed input reads as none. */
        @JvmStatic
        fun fromManifest(json: String): BundledRoutes {
            return try {
                val root = JSONObject(json.replace("\uFEFF", ""))
                val documentArray = root.optJSONArray("documents") ?: return empty()
                val built = ArrayList<String>()
                for (index in 0 until documentArray.length()) {
                    val path = documentArray.optJSONObject(index)?.optString("path", "") ?: ""
                    if (path.isNotEmpty()) built.add(path)
                }

                val bundled = root.optJSONArray("bundled") ?: return empty()
                val routes = ArrayList<Route>()
                for (index in 0 until bundled.length()) {
                    val entry = bundled.optJSONObject(index) ?: continue
                    val pattern = entry.optString("pattern", "")
                    val draws = entry.optString("draws", "")
                    // The member app is one shell document (ADR-0287, ADR-0287):
                    // every bundled pattern is owned when the build emitted
                    // that shell. `draws` still tells a page from a tab.
                    if (pattern.startsWith("/") && built.contains("/")) {
                        routes.add(Route(pattern, draws))
                    }
                }
                BundledRoutes(routes, built)
            } catch (_: JSONException) {
                empty()
            }
        }

        /**
         * Reads the active installed bundle's route list when it has one (#2511),
         * else the manifest the build put in the APK; missing reads as remote-only.
         */
        @JvmStatic
        fun load(context: Context): BundledRoutes {
            val active = ShellBundleStore.activeDir(context, BuildConfig.VERSION_CODE)
            if (active != null) {
                val file = File(active, "routes.json")
                if (file.isFile) {
                    try {
                        return fromManifest(file.readText())
                    } catch (_: Exception) {
                        // fall through to the APK's manifest
                    }
                }
            }
            return try {
                context.assets.open(ASSET).bufferedReader(Charsets.UTF_8).use { reader ->
                    fromManifest(reader.readText())
                }
            } catch (_: Exception) {
                empty()
            }
        }

        /** An empty list, which keeps every link on the live origin. */
        @JvmStatic
        fun empty(): BundledRoutes = BundledRoutes(emptyList(), emptyList())

        /** `encodeURIComponent`, which is what `route-table.ts` writes into a query. */
        private fun encodeComponent(value: String): String {
            val safe = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"
            val out = StringBuilder()
            for (byte in value.toByteArray(Charsets.UTF_8)) {
                val code = byte.toInt() and 0xFF
                if (code < 128 && safe.indexOf(code.toChar()) >= 0) {
                    out.append(code.toChar())
                } else {
                    out.append('%')
                    out.append(HEX[code shr 4])
                    out.append(HEX[code and 0x0F])
                }
            }
            return out.toString()
        }
    }
}
