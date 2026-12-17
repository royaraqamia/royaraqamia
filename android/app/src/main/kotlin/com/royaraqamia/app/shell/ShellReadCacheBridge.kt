package com.royaraqamia.app.shell

import android.content.Context
import android.webkit.JavascriptInterface
import com.royaraqamia.app.session.SensitiveReadCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * `window.RoyShellReadCache`: the bundled WebView's origin-restricted bridge to
 * the shell's Keystore-backed [SensitiveReadCache] (#2584, ADR-0285).
 *
 * Same shape as `RoyShellAuth`: `call(id, method, payload)` does the crypto and
 * SQLite work on the IO dispatcher and answers on the page's thread through
 * `window.__royaReadCacheCallback(id, resultJson)`, so the WebView bridge thread
 * never blocks. `purgeStatus()` is the one synchronous read, used before first
 * paint to decide whether the legacy plaintext purge is still owed.
 *
 * The bridge validates identity, key, version and payload limits and returns
 * only the decrypted entry the page asked for — never the key, a raw ciphertext,
 * or another entry's row. It is attached only while the bundled origin is
 * loaded; [bundledOrigin] is the second line that refuses calls if a page ever
 * reaches the interface from elsewhere.
 */
class ShellReadCacheBridge(
    private val cache: SensitiveReadCache,
    private val emit: ScriptEmitter,
    private val purgeStatusJson: () -> String,
    private val recordPurge: (String) -> Unit,
    private val bundledOrigin: () -> Boolean = { true },
) {
    fun interface ScriptEmitter {
        fun emit(script: String)
    }

    constructor(
        context: Context,
        cache: SensitiveReadCache,
        emit: ScriptEmitter,
        bundledOrigin: () -> Boolean = { true },
    ) : this(
        cache = cache,
        emit = emit,
        purgeStatusJson = { DeviceMigration.readCachePurgeJson(context) },
        recordPurge = { body -> DeviceMigration.recordReadCachePurge(context, body) },
        bundledOrigin = bundledOrigin,
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** The persisted state of the one-time legacy read-cache purge. */
    @JavascriptInterface
    fun purgeStatus(): String =
        if (bundledOrigin()) purgeStatusJson()
        else JSONObject()
            .put("status", "pending")
            .put("attempts", 0)
            .put("error", JSONObject.NULL)
            .put("completedAt", JSONObject.NULL)
            .toString()

    /** Runs one cache operation asynchronously and returns its JSON answer. */
    @JavascriptInterface
    fun call(id: String, method: String, payload: String) {
        scope.launch {
            val result = handle(method, payload)
            emit.emit(
                "window.__royaReadCacheCallback && window.__royaReadCacheCallback(" +
                    JSONObject.quote(id) +
                    ", " +
                    JSONObject.quote(result) +
                    ")"
            )
        }
    }

    /** The pure operation handler, so JVM tests can hold validation without a WebView. */
    internal fun handle(method: String, payload: String): String {
        if (!bundledOrigin()) return error("forbidden").toString()
        val body =
            try {
                if (payload.isBlank()) JSONObject() else JSONObject(payload)
            } catch (_: JSONException) {
                return error("invalid").toString()
            }
        return try {
            val answer: JSONObject =
                when (method) {
                    "read" -> read(body)
                    "store" -> store(body)
                    "remove" -> remove(body)
                    "clearIdentity" -> clearIdentity(body)
                    "clearAll" -> {
                        cache.clearAll()
                        ok()
                    }
                    "prune" -> prune(body)
                    "usage" -> usage(body)
                    "bootPayload" -> bootPayload(body)
                    "purgeState" -> {
                        val state = runCatching { JSONObject(purgeStatusJson()) }.getOrElse { JSONObject() }
                        JSONObject().put("ok", true).put("state", state)
                    }
                    "recordPurge" -> {
                        recordPurge(body.toString())
                        val state = runCatching { JSONObject(purgeStatusJson()) }.getOrElse { JSONObject() }
                        JSONObject().put("ok", true).put("state", state)
                    }
                    else -> error("unknown_method")
                }
            answer.toString()
        } catch (_: Exception) {
            error("failed").toString()
        }
    }

    private fun read(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val key = keyOf(body) ?: return error("invalid")
        val version = versionOf(body) ?: return error("invalid")
        val maxAge = maxAgeOf(body) ?: return error("invalid")
        val entry = cache.read(identity, key, version, maxAge)
        return JSONObject().put("ok", true).put(
            "entry",
            if (entry == null) {
                JSONObject.NULL
            } else {
                JSONObject().put("data", entry.dataJson).put("updatedAt", entry.updatedAt)
            },
        )
    }

    private fun store(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val key = keyOf(body) ?: return error("invalid")
        val version = versionOf(body) ?: return error("invalid")
        val updatedAt = body.opt("updatedAt") as? Number ?: return error("invalid")
        val data = body.opt("data") as? String ?: return error("invalid")
        if (data.toByteArray(Charsets.UTF_8).size > SensitiveReadCache.MAX_ENTRY_BYTES) {
            return JSONObject().put("ok", true).put("stored", false).put("reason", "too_large")
        }
        val stored = cache.write(identity, key, version, data, updatedAt.toLong())
        return JSONObject().put("ok", true).put("stored", stored).apply {
            if (!stored) put("reason", "refused")
        }
    }

    /**
     * The bounded first-paint payload for the shell (#2609). It is the same
     * decrypted rows a keyed read would answer, scoped to one identity and
     * never a key or ciphertext; the page seeds only memory from it and still
     * revalidates and still asks the server before an action.
     */
    private fun bootPayload(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val maxAge =
            if (!body.has("maxAgeMs") || body.isNull("maxAgeMs")) {
                SensitiveReadCache.MAX_AGE_MS
            } else {
                val raw = (body.opt("maxAgeMs") as? Number)?.toLong() ?: return error("invalid")
                if (raw < -1) return error("invalid")
                raw
            }
        val now =
            if (body.has("now") && !body.isNull("now")) {
                val raw = (body.opt("now") as? Number)?.toLong() ?: return error("invalid")
                if (raw < 0) return error("invalid")
                raw
            } else {
                null
            }
        val payload =
            if (now == null) cache.bootstrap(identity, maxAge)
            else cache.bootstrap(identity, maxAge, now)
        if (payload == null) {
            return JSONObject().put("ok", true).put("payload", JSONObject.NULL)
        }
        val entries = org.json.JSONArray()
        for (entry in payload.entries) {
            entries.put(
                JSONObject()
                    .put("key", entry.key)
                    .put("version", entry.version)
                    .put("data", entry.dataJson)
                    .put("updatedAt", entry.updatedAt)
            )
        }
        val answer =
            JSONObject()
                .put("schema", payload.schema)
                .put("identity", payload.identity)
                .put("generatedAt", payload.generatedAt)
                .put("entries", entries)
        return JSONObject().put("ok", true).put("payload", answer)
    }

    private fun remove(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val key = keyOf(body) ?: return error("invalid")
        cache.remove(identity, key)
        return ok()
    }

    private fun clearIdentity(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        cache.clearIdentity(identity)
        return ok()
    }

    private fun prune(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val maxAge =
            if (!body.has("maxAgeMs") || body.isNull("maxAgeMs")) {
                SensitiveReadCache.MAX_AGE_MS
            } else {
                val raw = (body.opt("maxAgeMs") as? Number)?.toLong() ?: return error("invalid")
                if (raw < -1) return error("invalid")
                raw
            }
        val keep = HashSet<String>()
        val array = body.optJSONArray("keep")
        if (array != null) {
            if (array.length() > SensitiveReadCache.MAX_ENTRIES) return error("invalid")
            for (index in 0 until array.length()) {
                val value = array.optString(index, "")
                if (!SensitiveReadCache.isValidKey(value)) return error("invalid")
                keep.add(value)
            }
        }
        val now =
            when {
                body.has("now") && !body.isNull("now") -> {
                    val raw = (body.opt("now") as? Number)?.toLong() ?: return error("invalid")
                    if (raw < 0) return error("invalid")
                    raw
                }
                else -> System.currentTimeMillis()
            }
        val dropped = cache.prune(identity, maxAge, keep, now)
        return JSONObject().put("ok", true).put("dropped", dropped)
    }

    private fun usage(body: JSONObject): JSONObject {
        val identity = identityOf(body) ?: return error("invalid")
        val usage = cache.usage(identity)
        return JSONObject()
            .put("ok", true)
            .put("count", usage.count)
            .put("bytes", usage.bytes)
    }

    private fun identityOf(body: JSONObject): String? {
        val identity = body.opt("identity") as? String ?: return null
        return identity.takeIf { SensitiveReadCache.isValidIdentity(it) }
    }

    private fun keyOf(body: JSONObject): String? {
        val key = body.opt("key") as? String ?: return null
        return key.takeIf { SensitiveReadCache.isValidKey(it) }
    }

    private fun versionOf(body: JSONObject): Int? {
        val value = body.opt("version") as? Number ?: return null
        val asDouble = value.toDouble()
        val version = asDouble.toInt()
        if (asDouble != version.toDouble()) return null
        return version.takeIf { it >= 1 }
    }

    private fun maxAgeOf(body: JSONObject): Long? {
        if (!body.has("maxAgeMs") || body.isNull("maxAgeMs")) return -1L
        val value = (body.opt("maxAgeMs") as? Number)?.toLong() ?: return null
        return value.takeIf { it >= -1 }
    }

    private fun ok(): JSONObject = JSONObject().put("ok", true)

    private fun error(reason: String): JSONObject =
        JSONObject().put("ok", false).put("reason", reason)

    /** Stops any in-flight callback after the WebView goes away. */
    fun close() {
        scope.cancel()
    }

    companion object {
        const val NAME = "RoyShellReadCache"
    }
}
