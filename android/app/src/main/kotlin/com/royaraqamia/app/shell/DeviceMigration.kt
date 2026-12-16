package com.royaraqamia.app.shell

import android.content.Context
import java.io.File
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The one-time origin migration the bundle owes an upgraded device (#2514,
 * ADR-0283).
 *
 * The site at `https://royaraqamia.com` holds the old IndexedDB, the bundle at
 * `https://localhost` holds the new one, and neither origin can read the
 * other's storage. The shell therefore keeps the migration ids in its own
 * prefs and drives the three documents that need them:
 *
 * 1. the old origin's `/migrate?handoff=1` uploads the copy and records its ids;
 * 2. the bundle pulls, restores and confirms those ids;
 * 3. the old origin's `/migrate?done=<ids>&handoff=1` deletes its copy only
 *    after the server confirmed the pull.
 *
 * A fresh install has no old-origin IndexedDB, so it never opens the migration
 * page. A device with an unproven member copy keeps it at the old origin and
 * retries on a later launch, after sign-in has proved the account.
 */
object DeviceMigration {
    private const val PREFS = "roy_shell_migration"
    private const val KEY_STATE = "state"
    private const val SITE_ORIGIN = "https://royaraqamia.com"
    private const val UUID_RE =
        "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    private const val IDENTITY_RE =
        "^(?:guest|user:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$"
    private val UUID_REGEX = Regex(UUID_RE)
    private val IDENTITY_REGEX = Regex(IDENTITY_RE)

    private data class Entry(
        val migrationId: String,
        val identity: String,
        val records: Int,
        val bytes: Int,
    )

    private data class State(
        val phase: String = "none",
        val pending: List<Entry> = emptyList(),
        val confirmed: List<Entry> = emptyList(),
        val identities: Int = 0,
        val records: Int = 0,
        val bytes: Int = 0,
        val completedAt: Long? = null,
        val error: String? = null,
        val deferred: Boolean = false,
        /** `pending`, `failed` or `done`: the legacy plaintext read-cache purge (#2584). */
        val readCachePurge: String = "pending",
        val readCachePurgeAttempts: Int = 0,
        val readCachePurgeError: String? = null,
        val readCachePurgedAt: Long? = null,
    )

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Android's `optString` turns `JSONObject.NULL` into the literal `"null"`. */
    private fun nullableString(value: JSONObject, key: String): String? =
        if (value.isNull(key)) null
        else value.optString(key, "").takeIf { it.isNotEmpty() }

    private fun parseEntry(value: JSONObject): Entry? {
        val migrationId = value.optString("migrationId", "")
        val identity = value.optString("identity", "")
        if (!UUID_REGEX.matches(migrationId) || !IDENTITY_REGEX.matches(identity)) return null
        val records = value.optInt("records", 0).coerceAtLeast(0)
        val bytes = value.optInt("bytes", 0).coerceAtLeast(0)
        return Entry(migrationId.lowercase(), identity, records, bytes)
    }

    private fun parseEntries(raw: String?): List<Entry> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { index ->
                array.optJSONObject(index)?.let(::parseEntry)
            }
        } catch (_: JSONException) {
            emptyList()
        }
    }

    private fun encodeEntries(entries: List<Entry>): String {
        val array = JSONArray()
        for (entry in entries) {
            array.put(
                JSONObject()
                    .put("migrationId", entry.migrationId)
                    .put("identity", entry.identity)
                    .put("records", entry.records)
                    .put("bytes", entry.bytes)
            )
        }
        return array.toString()
    }

    private fun parseIds(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val array = JSONArray(raw)
            (0 until array.length())
                .mapNotNull { index -> array.optString(index, "").takeIf { UUID_REGEX.matches(it) } }
                .map { it.lowercase() }
        } catch (_: JSONException) {
            emptyList()
        }
    }

    private fun read(context: Context): State {
        val raw = prefs(context).getString(KEY_STATE, null) ?: return State()
        return try {
            val value = JSONObject(raw)
            val completedAt =
                if (value.has("completedAt") && !value.isNull("completedAt")) {
                    value.optLong("completedAt")
                } else {
                    null
                }
            val error = nullableString(value, "error")
            val purgeStatus =
                value.optString("readCachePurge", "pending").takeIf {
                    it == "pending" || it == "failed" || it == "done"
                } ?: "pending"
            val purgeError = nullableString(value, "readCachePurgeError")
            val purgedAt =
                if (value.has("readCachePurgedAt") && !value.isNull("readCachePurgedAt")) {
                    value.optLong("readCachePurgedAt")
                } else {
                    null
                }
            State(
                phase = value.optString("phase", "none"),
                pending = parseEntries(value.optString("pending", "[]")),
                confirmed = parseEntries(value.optString("confirmed", "[]")),
                identities = value.optInt("identities", 0).coerceAtLeast(0),
                records = value.optInt("records", 0).coerceAtLeast(0),
                bytes = value.optInt("bytes", 0).coerceAtLeast(0),
                completedAt = completedAt,
                error = error,
                deferred = value.optBoolean("deferred", false),
                readCachePurge = purgeStatus,
                readCachePurgeAttempts = value.optInt("readCachePurgeAttempts", 0).coerceAtLeast(0),
                readCachePurgeError = purgeError,
                readCachePurgedAt = purgedAt,
            )
        } catch (_: JSONException) {
            State()
        }
    }

    private fun write(context: Context, state: State) {
        val value =
            JSONObject()
                .put("phase", state.phase)
                .put("pending", encodeEntries(state.pending))
                .put("confirmed", encodeEntries(state.confirmed))
                .put("identities", state.identities)
                .put("records", state.records)
                .put("bytes", state.bytes)
                .put("completedAt", state.completedAt ?: JSONObject.NULL)
                .put("error", state.error ?: JSONObject.NULL)
                .put("deferred", state.deferred)
                .put("readCachePurge", state.readCachePurge)
                .put("readCachePurgeAttempts", state.readCachePurgeAttempts)
                .put("readCachePurgeError", state.readCachePurgeError ?: JSONObject.NULL)
                .put("readCachePurgedAt", state.readCachePurgedAt ?: JSONObject.NULL)
        prefs(context).edit().putString(KEY_STATE, value.toString()).apply()
    }

    /**
     * A new activity launch retries anything the bundle could not finish in the
     * previous process. Within one process a failed or refused restore is not
     * retried on every document navigation.
     */
    @JvmStatic
    fun beginLaunch(context: Context) {
        val state = read(context)
        if (state.deferred) write(context, state.copy(deferred = false))
    }

    /**
     * The old-origin URL the shell should open before the bundle, or null when
     * the bundle is the right first document.
     */
    @JvmStatic
    fun launchUrl(context: Context, hasOldOriginData: Boolean): String? {
        val state = read(context)
        return when {
            state.phase == "done" -> null
            state.phase == "awaiting-cleanup" && state.confirmed.isNotEmpty() -> {
                val ids = state.confirmed.joinToString(",") { it.migrationId }
                "$SITE_ORIGIN/migrate?done=$ids&handoff=1"
            }
            state.phase == "awaiting-restore" && state.pending.isNotEmpty() -> null
            state.phase == "uploading" || (state.phase == "none" && hasOldOriginData) -> {
                if (state.phase != "uploading") write(context, state.copy(phase = "uploading"))
                "$SITE_ORIGIN/migrate?handoff=1"
            }
            else -> null
        }
    }

    /**
     * Whether the WebView's own data directory still holds IndexedDB for the
     * old origin. A fresh install has none, so it never opens `/migrate`.
     */
    @JvmStatic
    fun hasOldOriginData(context: Context): Boolean {
        val dataDir = context.applicationContext.dataDir
        val roots =
            listOf(
                File(dataDir, "app_webview"),
                File(dataDir, "webview"),
                context.applicationContext.getDir("webview", Context.MODE_PRIVATE),
            )
        return roots.any { findOldOriginIndexedDb(it, 0) }
    }

    internal fun findOldOriginIndexedDb(dir: File, depth: Int): Boolean {
        if (!dir.exists() || !dir.isDirectory || depth > 6) return false
        val children = dir.listFiles() ?: return false
        for (child in children) {
            if (!child.isDirectory) continue
            val name = child.name.lowercase()
            if (name.contains("indexeddb") && name.contains("royaraqamia.com")) return true
            if (findOldOriginIndexedDb(child, depth + 1)) return true
        }
        return false
    }

    /** The ids the bundle still has to restore; empty once this launch tried. */
    @JvmStatic
    fun pendingJson(context: Context): String {
        val state = read(context)
        if (state.deferred || state.phase == "done") return "[]"
        return encodeEntries(state.pending)
    }

    @JvmStatic
    fun statusJson(context: Context): String {
        val state = read(context)
        return JSONObject()
            .put("phase", state.phase)
            .put("identities", state.identities)
            .put("records", state.records)
            .put("bytes", state.bytes)
            .put("confirmed", state.confirmed.size)
            .put("completedAt", state.completedAt ?: JSONObject.NULL)
            .put("error", state.error ?: JSONObject.NULL)
            .put("readCachePurge", readCachePurgeObject(state))
            .toString()
    }

    private fun readCachePurgeObject(state: State): JSONObject =
        JSONObject()
            .put("status", state.readCachePurge)
            .put("attempts", state.readCachePurgeAttempts)
            .put("error", state.readCachePurgeError ?: JSONObject.NULL)
            .put("completedAt", state.readCachePurgedAt ?: JSONObject.NULL)

    /** The one-time plaintext read-cache purge's persisted state (#2584). */
    @JvmStatic
    fun readCachePurgeJson(context: Context): String =
        readCachePurgeObject(read(context)).toString()

    /** The bundle reports one purge attempt; a failure stays pending for retry. */
    @JvmStatic
    fun recordReadCachePurge(context: Context, raw: String) {
        val body =
            try {
                JSONObject(raw)
            } catch (_: JSONException) {
                JSONObject()
            }
        val ok = body.optBoolean("ok", false)
        val error = nullableString(body, "error")
        val state = read(context)
        if (state.readCachePurge == "done" && !ok) return
        write(
            context,
            state.copy(
                readCachePurge = if (ok) "done" else "failed",
                readCachePurgeAttempts = state.readCachePurgeAttempts + 1,
                readCachePurgeError = if (ok) null else (error ?: "failed"),
                readCachePurgedAt = if (ok) System.currentTimeMillis() else state.readCachePurgedAt,
            ),
        )
    }

    /** The old page uploaded these copies; the bundle may now pull them. */
    @JvmStatic
    fun handoff(context: Context, raw: String) {
        val entries = parseEntries(raw)
        if (entries.isEmpty()) return
        val state = read(context)
        write(
            context,
            state.copy(
                phase = "awaiting-restore",
                pending = entries,
                confirmed = emptyList(),
                identities = entries.size,
                records = entries.sumOf { it.records },
                bytes = entries.sumOf { it.bytes },
                completedAt = null,
                error = null,
                deferred = false,
            ),
        )
    }

    /** The bundle restored and confirmed a subset; only those may be deleted. */
    @JvmStatic
    fun restoreResult(context: Context, raw: String) {
        val state = read(context)
        val body =
            try {
                JSONObject(raw)
            } catch (_: JSONException) {
                JSONObject()
            }
        val confirmedIds = parseIds(body.optJSONArray("confirmed")?.toString()).toSet()
        val moved = state.pending.filter { it.migrationId in confirmedIds }
        val remaining = state.pending.filterNot { it.migrationId in confirmedIds }
        val error = nullableString(body, "error")
        val phase =
            when {
                moved.isNotEmpty() -> "awaiting-cleanup"
                remaining.isEmpty() -> "done"
                else -> "awaiting-restore"
            }
        write(
            context,
            state.copy(
                phase = phase,
                pending = remaining,
                confirmed = moved,
                completedAt = if (phase == "done") System.currentTimeMillis() else null,
                error = error,
                deferred = true,
            ),
        )
    }

    /** The old page deleted these identities' databases after confirmation. */
    @JvmStatic
    fun cleaned(context: Context, raw: String) {
        val state = read(context)
        val removed = parseIds(raw).toSet()
        val confirmed = state.confirmed.filterNot { it.migrationId in removed }
        val empty = state.pending.isEmpty() && confirmed.isEmpty()
        write(
            context,
            state.copy(
                phase = if (empty) "done" else "awaiting-restore",
                confirmed = confirmed,
                completedAt = if (empty) System.currentTimeMillis() else null,
                error = if (empty) null else state.error,
                deferred = true,
            ),
        )
    }

    /** The old page found no Local Store rows; there is nothing to carry. */
    @JvmStatic
    fun noData(context: Context) {
        val state = read(context)
        write(
            context,
            state.copy(
                phase = "done",
                pending = emptyList(),
                confirmed = emptyList(),
                identities = 0,
                records = 0,
                bytes = 0,
                completedAt = System.currentTimeMillis(),
                error = null,
                deferred = true,
            ),
        )
    }
}
