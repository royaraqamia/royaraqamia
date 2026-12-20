package com.royaraqamia.app.shell

import android.webkit.JavascriptInterface
import com.royaraqamia.app.session.SensitiveReadCache
import com.royaraqamia.app.store.local.EncryptedLocalStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * `window.RoyShellLocalStore`: the bundled WebView's origin-restricted bridge
 * to the unified encrypted Local Store (#2620, Phase 1).
 *
 * The shape matches `RoyShellReadCache`: `call(id, method, payload)` runs the
 * crypto and SQLite work on the IO dispatcher and answers through
 * `window.__royaLocalStoreCallback(id, resultJson)` so the WebView bridge thread
 * never blocks. Only the bundled origin receives the interface, and the bridge
 * refuses calls from anywhere else.
 */
class ShellLocalStoreBridge(
    private val localStore: EncryptedLocalStore,
    private val emit: ScriptEmitter,
    private val bundledOrigin: () -> Boolean = { true },
) {
    fun interface ScriptEmitter {
        fun emit(script: String)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @JavascriptInterface
    fun call(id: String, method: String, payload: String) {
        scope.launch {
            val result = handle(method, payload)
            emit.emit(
                "window.__royaLocalStoreCallback && window.__royaLocalStoreCallback(" +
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
            val answer =
                when (method) {
                    "open" -> open(body)
                    "close" -> nameOf(body)?.let { ok() } ?: error("invalid")
                    "readAll" -> readAll(body)
                    "getOne" -> getOne(body)
                    "commitChanges" -> commitChanges(body)
                    "delete" -> delete(body)
                    "clear" -> clear(body)
                    "getOutbox" -> getOutbox(body)
                    "getOutboxEntry" -> getOutboxEntry(body)
                    "putOutboxEntries" -> putOutboxEntries(body)
                    "deleteOutboxEntries" -> deleteOutboxEntries(body)
                    "clearIdentity" -> clearIdentity(body)
                    "clearAll" -> {
                        localStore.clearAll()
                        ok()
                    }
                    else -> error("unknown_method")
                }
            answer.toString()
        } catch (_: Exception) {
            error("failed").toString()
        }
    }

    private fun open(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val stores = mutableMapOf<String, String>()
        val raw = body.optJSONObject("stores")
        if (raw != null) {
            for (key in raw.keys()) {
                val path = raw.optString(key, "")
                if (!EncryptedLocalStore.isValidStoreNameFor(key) ||
                    !EncryptedLocalStore.isValidKeyPathFor(path)
                ) {
                    return error("invalid")
                }
                stores[key] = path
            }
        }
        localStore.registerKeyPaths(name, stores)
        return ok()
    }

    private fun readAll(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val store = storeOf(body) ?: return error("invalid")
        val rows = JSONArray()
        for (row in localStore.readAll(name, store)) rows.put(row)
        return JSONObject().put("ok", true).put("rows", rows)
    }

    private fun getOne(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val store = storeOf(body) ?: return error("invalid")
        if (!body.has("key") || body.isNull("key")) return error("invalid")
        val row = localStore.getOne(name, store, body.opt("key"))
        return JSONObject()
            .put("ok", true)
            .put("row", if (row == null) JSONObject.NULL else row)
    }

    private fun commitChanges(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val changes = body.optJSONArray("changes") ?: return error("invalid")
        val intent =
            if (body.has("intent") && !body.isNull("intent")) {
                body.optJSONObject("intent") ?: return error("invalid")
            } else {
                null
            }
        val replacedRaw = body.optJSONArray("replaceOutboxTypes")
        val replacedTypes = mutableListOf<String>()
        if (replacedRaw != null) {
            for (index in 0 until replacedRaw.length()) {
                val type = replacedRaw.optString(index, "")
                if (type.isEmpty()) return error("invalid")
                replacedTypes.add(type)
            }
        }
        val committed = localStore.commitChanges(name, changes, intent, replacedTypes)
        return JSONObject().put("ok", true).put("committed", committed)
    }

    private fun delete(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val store = storeOf(body) ?: return error("invalid")
        val keys = body.optJSONArray("keys") ?: return error("invalid")
        val deleted = localStore.delete(name, store, keys)
        return JSONObject().put("ok", true).put("deleted", deleted)
    }

    private fun clear(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val raw = body.optJSONArray("stores") ?: return error("invalid")
        val stores = mutableListOf<String>()
        for (index in 0 until raw.length()) {
            val store = raw.optString(index, "")
            if (!EncryptedLocalStore.isValidStoreNameFor(store)) return error("invalid")
            stores.add(store)
        }
        val cleared = localStore.clear(name, stores)
        return JSONObject().put("ok", true).put("cleared", cleared)
    }

    private fun getOutbox(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        var after = 0L
        var limit: Int? = null
        if (body.has("page") && !body.isNull("page")) {
            val page = body.optJSONObject("page") ?: return error("invalid")
            if (page.has("after") && !page.isNull("after")) {
                after = (page.opt("after") as? Number)?.toLong() ?: return error("invalid")
                if (after < 0) return error("invalid")
            }
            if (page.has("limit") && !page.isNull("limit")) {
                val value = (page.opt("limit") as? Number)?.toInt() ?: return error("invalid")
                if (value < 0) return error("invalid")
                limit = value
            }
        }
        val entries = JSONArray()
        for (entry in localStore.getOutbox(name, after, limit)) entries.put(entry)
        return JSONObject().put("ok", true).put("entries", entries)
    }

    private fun getOutboxEntry(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val seq = (body.opt("seq") as? Number)?.toLong() ?: return error("invalid")
        if (seq < 1) return error("invalid")
        val entry = localStore.getOutboxEntry(name, seq)
        return JSONObject()
            .put("ok", true)
            .put("entry", if (entry == null) JSONObject.NULL else entry)
    }

    private fun putOutboxEntries(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val entries = body.optJSONArray("entries") ?: return error("invalid")
        val stored = localStore.putOutboxEntries(name, entries)
        return JSONObject().put("ok", true).put("stored", stored)
    }

    private fun deleteOutboxEntries(body: JSONObject): JSONObject {
        val name = nameOf(body) ?: return error("invalid")
        val raw = body.optJSONArray("seqs") ?: return error("invalid")
        val seqs = mutableListOf<Long>()
        for (index in 0 until raw.length()) {
            val seq = (raw.opt(index) as? Number)?.toLong() ?: return error("invalid")
            if (seq < 1) return error("invalid")
            seqs.add(seq)
        }
        val removed = localStore.deleteOutboxEntries(name, seqs)
        return JSONObject().put("ok", true).put("removed", removed)
    }

    private fun clearIdentity(body: JSONObject): JSONObject {
        val identity = body.opt("identity") as? String ?: return error("invalid")
        if (!SensitiveReadCache.isValidIdentity(identity)) return error("invalid")
        val cleared = localStore.clearIdentity(identity)
        return JSONObject().put("ok", true).put("cleared", cleared)
    }

    private fun nameOf(body: JSONObject): String? {
        val name = body.opt("name") as? String ?: return null
        return name.takeIf { EncryptedLocalStore.isValidPartitionName(it) }
    }

    private fun storeOf(body: JSONObject): String? {
        val store = body.opt("store") as? String ?: return null
        return store.takeIf { EncryptedLocalStore.isValidStoreNameFor(it) && it != "outbox" }
    }

    private fun ok(): JSONObject = JSONObject().put("ok", true)

    private fun error(reason: String): JSONObject =
        JSONObject().put("ok", false).put("reason", reason)

    /** Stops any in-flight callback after the WebView goes away. */
    fun close() {
        scope.cancel()
    }

    companion object {
        const val NAME = "RoyShellLocalStore"
    }
}
