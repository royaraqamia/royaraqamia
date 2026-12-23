package com.royaraqamia.app.session

import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * One bounded, non-secret record of what the session coordinator did on this
 * device.
 *
 * The first-open bug happens before a console can be attached and often clears
 * itself on the second open, so the device itself has to remember the attempt.
 * Nothing here carries a token, an email, a user id or a page: only the
 * operation, the caller, the outcome and the conditions that decide it.
 */
@Serializable
data class SessionDiagnosticEntry(
    val at: Long,
    val operation: String,
    val caller: String,
    val result: String,
    val source: String,
    val network: Boolean,
    val durationMs: Long,
    val powerSave: Boolean,
    val liveDocumentOwner: Boolean,
    val detail: String? = null,
)

/** A small persisted ring of session events, read by the diagnostics screen. */
class SessionDiagnostics(
    private val storage: KeyValueStorage? = null,
    private val powerSaveMode: () -> Boolean = { false },
    private val wallClockMs: () -> Long = { System.currentTimeMillis() },
    private val maxEntries: Int = 16,
) {
    private val lock = Any()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val entries = ArrayDeque<SessionDiagnosticEntry>()

    init {
        load()
    }

    fun record(entry: SessionDiagnosticEntry) {
        synchronized(lock) {
            entries.addLast(entry)
            while (entries.size > maxEntries) entries.removeFirst()
            persistLocked()
        }
    }

    fun record(
        operation: String,
        caller: String,
        result: String,
        source: String,
        network: Boolean,
        durationMs: Long,
        liveDocumentOwner: Boolean,
        detail: String? = null,
    ) {
        record(
            SessionDiagnosticEntry(
                at = wallClockMs(),
                operation = operation,
                caller = caller.take(CALLER_LIMIT),
                result = result.take(RESULT_LIMIT),
                source = source.take(SOURCE_LIMIT),
                network = network,
                durationMs = durationMs.coerceAtLeast(0),
                powerSave = powerSaveMode(),
                liveDocumentOwner = liveDocumentOwner,
                detail = detail?.take(DETAIL_LIMIT),
            )
        )
    }

    fun snapshot(): List<SessionDiagnosticEntry> = synchronized(lock) { entries.toList() }

    fun toJson(): String = synchronized(lock) { json.encodeToString(entries.toList()) }

    private fun load() {
        val raw = runCatching { storage?.read(KEY) }.getOrNull() ?: return
        val parsed = runCatching { json.decodeFromString<List<SessionDiagnosticEntry>>(raw) }.getOrNull()
            ?: return
        synchronized(lock) {
            entries.clear()
            entries.addAll(parsed.takeLast(maxEntries))
        }
    }

    private fun persistLocked() {
        runCatching { storage?.write(KEY, json.encodeToString(entries.toList())) }
    }

    companion object {
        const val KEY = "rr:session:diagnostics:v1"
        private const val CALLER_LIMIT = 40
        private const val RESULT_LIMIT = 40
        private const val SOURCE_LIMIT = 24
        private const val DETAIL_LIMIT = 120
    }
}
