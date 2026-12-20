package com.royaraqamia.app.store.local

import com.royaraqamia.app.session.ReadCacheCipher
import com.royaraqamia.app.store.outbox.OutboxRules
import org.json.JSONArray
import org.json.JSONObject

/**
 * One sealed Local Store row or Outbox entry, as the persistence layer keeps it.
 *
 * The partition and store names and a record's key are addressing metadata; the
 * user's row, the intent payload and every other field live inside the sealed
 * JSON string. That is the same boundary [com.royaraqamia.app.session.SensitiveReadCache]
 * keeps: a device dump yields keys and ciphertext, never note text or a queued
 * write.
 */
data class SealedLocalRecord(val key: String, val sealedValue: String)

data class SealedOutboxRow(val seq: Long, val status: String, val sealedEntry: String)

/**
 * The app-private persistence behind [EncryptedLocalStore].
 *
 * The SQLite implementation lives in [SqliteLocalStorePersistence]; tests use
 * [MemoryLocalStorePersistence]. Keeping the transactional contract on this
 * interface is what lets the crypto and precedence rules run on the JVM without
 * an Android device.
 */
interface LocalStorePersistence {
    /** Runs [block] atomically; an exception rolls the transaction back. */
    fun <T> transaction(block: () -> T): T

    fun listRecords(partition: String, store: String): List<SealedLocalRecord>

    fun getRecord(partition: String, store: String, key: String): SealedLocalRecord?

    fun putRecord(partition: String, store: String, key: String, sealedValue: String)

    fun deleteRecord(partition: String, store: String, key: String)

    fun deleteRecords(partition: String, stores: List<String>)

    fun deletePartition(partition: String)

    fun listOutbox(partition: String, after: Long, limit: Int?): List<SealedOutboxRow>

    fun getOutboxRow(partition: String, seq: Long): SealedOutboxRow?

    fun putOutboxRow(partition: String, seq: Long, status: String, sealedEntry: String)

    fun deleteOutboxRows(partition: String, seqs: List<Long>)

    fun clearOutbox(partition: String)

    fun countOutbox(partition: String, status: String): Int

    /** Next monotonic replay key for [partition]; never reused after a delete. */
    fun allocateOutboxSeq(partition: String): Long

    /** Advances the generator past a copied row's `seq`. */
    fun advanceOutboxSeq(partition: String, next: Long)

    fun distinctPartitions(): List<String>

    fun clearAll()
}

/** A process-lifetime persistence for JVM tests and previews. */
class MemoryLocalStorePersistence : LocalStorePersistence {
    private val records = linkedMapOf<Triple<String, String, String>, String>()
    private val outbox = linkedMapOf<Pair<String, Long>, SealedOutboxRow>()
    private val nextSeq = mutableMapOf<String, Long>()

    @Synchronized
    override fun <T> transaction(block: () -> T): T {
        val recordSnapshot = records.toMap()
        val outboxSnapshot = outbox.toMap()
        val seqSnapshot = nextSeq.toMap()
        return try {
            block()
        } catch (failure: Throwable) {
            records.clear()
            records.putAll(recordSnapshot)
            outbox.clear()
            outbox.putAll(outboxSnapshot)
            nextSeq.clear()
            nextSeq.putAll(seqSnapshot)
            throw failure
        }
    }

    @Synchronized
    override fun listRecords(partition: String, store: String): List<SealedLocalRecord> =
        records.entries
            .filter { it.key.first == partition && it.key.second == store }
            .sortedBy { it.key.third }
            .map { SealedLocalRecord(it.key.third, it.value) }

    @Synchronized
    override fun getRecord(partition: String, store: String, key: String): SealedLocalRecord? =
        records[Triple(partition, store, key)]?.let { SealedLocalRecord(key, it) }

    @Synchronized
    override fun putRecord(partition: String, store: String, key: String, sealedValue: String) {
        records[Triple(partition, store, key)] = sealedValue
    }

    @Synchronized
    override fun deleteRecord(partition: String, store: String, key: String) {
        records.remove(Triple(partition, store, key))
    }

    @Synchronized
    override fun deleteRecords(partition: String, stores: List<String>) {
        if (stores.isEmpty()) return
        val wanted = stores.toSet()
        records.keys.removeAll { it.first == partition && it.second in wanted }
    }

    @Synchronized
    override fun deletePartition(partition: String) {
        records.keys.removeAll { it.first == partition }
        outbox.keys.removeAll { it.first == partition }
        nextSeq.remove(partition)
    }

    @Synchronized
    override fun listOutbox(partition: String, after: Long, limit: Int?): List<SealedOutboxRow> {
        val rows =
            outbox.entries
                .filter { it.key.first == partition && it.key.second > after }
                .sortedBy { it.key.second }
                .map { it.value }
        return if (limit == null) rows else rows.take(limit.coerceAtLeast(0))
    }

    @Synchronized
    override fun getOutboxRow(partition: String, seq: Long): SealedOutboxRow? =
        outbox[partition to seq]

    @Synchronized
    override fun putOutboxRow(partition: String, seq: Long, status: String, sealedEntry: String) {
        outbox[partition to seq] = SealedOutboxRow(seq, status, sealedEntry)
    }

    @Synchronized
    override fun deleteOutboxRows(partition: String, seqs: List<Long>) {
        for (seq in seqs) outbox.remove(partition to seq)
    }

    @Synchronized
    override fun clearOutbox(partition: String) {
        outbox.keys.removeAll { it.first == partition }
    }

    @Synchronized
    override fun countOutbox(partition: String, status: String): Int =
        outbox.entries.count { it.key.first == partition && it.value.status == status }

    @Synchronized
    override fun allocateOutboxSeq(partition: String): Long {
        val next = nextSeq[partition] ?: 1L
        nextSeq[partition] = next + 1
        return next
    }

    @Synchronized
    override fun advanceOutboxSeq(partition: String, next: Long) {
        val current = nextSeq[partition] ?: 1L
        if (next > current) nextSeq[partition] = next
    }

    @Synchronized
    override fun distinctPartitions(): List<String> =
        (records.keys.map { it.first } + outbox.keys.map { it.first }).distinct().sorted()

    @Synchronized
    override fun clearAll() {
        records.clear()
        outbox.clear()
        nextSeq.clear()
    }
}

private const val OUTBOX_STORE = "outbox"
private const val ENVELOPE_PREFIX = "sealed:v1:"
private val FALLBACK_KEY_FIELDS = arrayOf("clientId", "id", "key", "seq")

/**
 * The unified encrypted Local Store (#2620, Phase 1).
 *
 * One SQLite-backed persistence holds every product and identity partition, and
 * every record and Outbox entry is sealed with the session key holder's cipher
 * under associated data naming its address (`partition`, store, key or Outbox
 * `seq` + id). A ciphertext copied to another store, key or partition cannot be
 * opened, and a refused seal fails the commit rather than writing plaintext.
 *
 * The operations are the native half of `LocalStoreAdapter`
 * (`frontend/shared/local-store/adapter.ts`): named stores, atomic
 * record+intent commits with the pending cap, deletes/clear, ordered Outbox
 * pages and the closed-by-bridge rule.
 */
class EncryptedLocalStore(
    private val persistence: LocalStorePersistence,
    private val cipher: ReadCacheCipher,
) {
    private val keyPaths = mutableMapOf<String, Map<String, String>>()

    /** Records the key-path map the page opened this partition with. */
    @Synchronized
    fun registerKeyPaths(partition: String, stores: Map<String, String>) {
        if (!isValidPartition(partition)) return
        keyPaths[partition] = stores.filter { (name, path) -> isValidStoreName(name) && isValidKeyPath(path) }
    }

    @Synchronized
    fun readAll(partition: String, store: String): List<JSONObject> {
        if (!isValidPartition(partition) || !isValidRecordStore(store)) return emptyList()
        return persistence.listRecords(partition, store).mapNotNull { row ->
            val plain = openOrDrop(partition, store, row) ?: return@mapNotNull null
            runCatching { JSONObject(plain) }.getOrNull()
        }
    }

    @Synchronized
    fun getOne(partition: String, store: String, keyValue: Any?): JSONObject? {
        if (!isValidPartition(partition) || !isValidRecordStore(store)) return null
        val key = LocalStoreKeyCodec.encode(keyValue) ?: return null
        val row = persistence.getRecord(partition, store, key) ?: return null
        val plain = openOrDrop(partition, store, row) ?: return null
        return runCatching { JSONObject(plain) }.getOrNull()
    }

    @Synchronized
    fun commitChanges(
        partition: String,
        changes: JSONArray,
        intent: JSONObject? = null,
        replaceOutboxTypes: Collection<String> = emptyList(),
    ): Boolean {
        if (!isValidPartition(partition)) return false
        val replacedTypes = replaceOutboxTypes.toSet()
        if (changes.length() == 0 && intent == null && replacedTypes.isEmpty()) return true
        return try {
            persistence.transaction {
                if (replacedTypes.isNotEmpty()) {
                    val replacedSeqs =
                        persistence.listOutbox(partition, 0, null).mapNotNull { row ->
                            val entry = decryptOutbox(partition, row) ?: return@mapNotNull null
                            if (replacedTypes.contains(entry.optString("type"))) row.seq else null
                        }
                    if (replacedSeqs.isNotEmpty()) {
                        persistence.deleteOutboxRows(partition, replacedSeqs)
                    }
                }
                if (intent != null &&
                    persistence.countOutbox(partition, "pending") >= OutboxRules.MAX_PENDING
                ) {
                    throw IllegalStateException("outbox cap reached")
                }

                for (index in 0 until changes.length()) {
                    val change = changes.optJSONObject(index) ?: throw IllegalArgumentException("bad change")
                    val store = change.optString("store", "")
                    if (!isValidStoreName(store)) throw IllegalArgumentException("bad store")
                    if (store == OUTBOX_STORE) {
                        if (change.has("put") && !change.isNull("put")) {
                            val row = JSONObject((change.opt("put") as JSONObject).toString())
                            val seq = outboxSeqOf(row, partition)
                            row.put("seq", seq)
                            val status = outboxStatusOf(row)
                            val id = requireOutboxId(row)
                            persistence.putOutboxRow(
                                partition,
                                seq,
                                status,
                                seal(row.toString(), aadOutbox(partition, seq)),
                            )
                        } else if (change.has("delete")) {
                            val seq = sequenceOf(change.opt("delete"))
                                ?: throw IllegalArgumentException("bad outbox delete")
                            persistence.deleteOutboxRows(partition, listOf(seq))
                        }
                    } else {
                        if (change.has("put") && !change.isNull("put")) {
                            val row = change.opt("put") as JSONObject
                            val key = keyForRow(partition, store, row)
                                ?: throw IllegalArgumentException("row has no key")
                            persistence.putRecord(
                                partition,
                                store,
                                key,
                                seal(row.toString(), aadRecord(partition, store, key)),
                            )
                        } else if (change.has("delete")) {
                            val key = LocalStoreKeyCodec.encode(change.opt("delete"))
                                ?: throw IllegalArgumentException("bad key")
                            persistence.deleteRecord(partition, store, key)
                        }
                    }
                }

                if (intent != null) {
                    val row = JSONObject(intent.toString())
                    val seq = persistence.allocateOutboxSeq(partition)
                    row.put("seq", seq)
                    val status = outboxStatusOf(row)
                    requireOutboxId(row)
                    persistence.putOutboxRow(
                        partition,
                        seq,
                        status,
                        seal(row.toString(), aadOutbox(partition, seq)),
                    )
                }
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun delete(partition: String, store: String, keys: JSONArray): Boolean {
        if (!isValidPartition(partition) || !isValidStoreName(store)) return false
        return try {
            persistence.transaction {
                if (store == OUTBOX_STORE) {
                    val seqs = mutableListOf<Long>()
                    for (index in 0 until keys.length()) {
                        sequenceOf(keys.opt(index))?.let { seqs.add(it) }
                    }
                    persistence.deleteOutboxRows(partition, seqs)
                } else {
                    for (index in 0 until keys.length()) {
                        val key = LocalStoreKeyCodec.encode(keys.opt(index))
                            ?: throw IllegalArgumentException("bad key")
                        persistence.deleteRecord(partition, store, key)
                    }
                }
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun clear(partition: String, stores: List<String>): Boolean {
        if (!isValidPartition(partition)) return false
        if (stores.isEmpty()) return true
        return try {
            persistence.transaction {
                if (stores.contains(OUTBOX_STORE)) persistence.clearOutbox(partition)
                persistence.deleteRecords(partition, stores.filter { it != OUTBOX_STORE })
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun getOutbox(partition: String, after: Long, limit: Int?): List<JSONObject> {
        if (!isValidPartition(partition)) return emptyList()
        return persistence.listOutbox(partition, after, limit).mapNotNull { row ->
            val entry = decryptOutbox(partition, row) ?: return@mapNotNull null
            entry
        }
    }

    @Synchronized
    fun getOutboxEntry(partition: String, seq: Long): JSONObject? {
        if (!isValidPartition(partition)) return null
        val row = persistence.getOutboxRow(partition, seq) ?: return null
        return decryptOutbox(partition, row)
    }

    @Synchronized
    fun putOutboxEntries(partition: String, entries: JSONArray): Boolean {
        if (!isValidPartition(partition)) return false
        if (entries.length() == 0) return true
        return try {
            persistence.transaction {
                for (index in 0 until entries.length()) {
                    val entry = entries.optJSONObject(index) as JSONObject
                    val row = JSONObject(entry.toString())
                    val seq = (row.opt("seq") as? Number)?.toLong()
                        ?: throw IllegalArgumentException("outbox entry has no seq")
                    row.put("seq", seq)
                    val status = outboxStatusOf(row)
                    requireOutboxId(row)
                    persistence.putOutboxRow(
                        partition,
                        seq,
                        status,
                        seal(row.toString(), aadOutbox(partition, seq)),
                    )
                    persistence.advanceOutboxSeq(partition, seq + 1)
                }
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun deleteOutboxEntries(partition: String, seqs: List<Long>): Boolean {
        if (!isValidPartition(partition)) return false
        return try {
            persistence.transaction { persistence.deleteOutboxRows(partition, seqs) }
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun countOutbox(partition: String, status: String): Int {
        if (!isValidPartition(partition)) return 0
        return persistence.countOutbox(partition, status)
    }

    /** Updates one queued intent and re-seals it; used by the background drain. */
    @Synchronized
    fun patchOutboxEntry(
        partition: String,
        seq: Long,
        attempts: Int,
        status: String,
        lastError: String?,
        nextAttemptAt: Long,
    ): Boolean {
        val entry = getOutboxEntry(partition, seq) ?: return false
        entry.put("attempts", attempts)
        entry.put("status", status)
        if (lastError == null) entry.put("lastError", JSONObject.NULL) else entry.put("lastError", lastError)
        entry.put("nextAttemptAt", nextAttemptAt)
        return putOutboxEntries(partition, JSONArray().put(entry))
    }

    /** Retention (#1653, ADR-0273): discards dead intents older than [cutoff]. */
    @Synchronized
    fun discardDeadOutbox(partition: String, cutoff: Long): Int {
        if (!isValidPartition(partition)) return 0
        val dead =
            getOutbox(partition, 0, null).filter { entry ->
                entry.optString("status") == "dead" && entry.optLong("createdAt", Long.MAX_VALUE) <= cutoff
            }
        if (dead.isEmpty()) return 0
        val seqs = dead.mapNotNull { (it.opt("seq") as? Number)?.toLong() }
        if (!deleteOutboxEntries(partition, seqs)) return 0
        return seqs.size
    }

    /** Drops every partition belonging to [identity], as a sign-out does. */
    @Synchronized
    fun clearIdentity(identity: String): Int {
        if (!SensitiveReadCacheIdentity.isValid(identity)) return 0
        val suffix = "__$identity"
        val leaving = persistence.distinctPartitions().filter { it.endsWith(suffix) }
        var cleared = 0
        for (partition in leaving) {
            if (deletePartition(partition)) cleared += 1
        }
        return cleared
    }

    private fun deletePartition(partition: String): Boolean =
        try {
            persistence.transaction { persistence.deletePartition(partition) }
            true
        } catch (_: Exception) {
            false
        }

    /** A rotated or lost Keystore key drops the whole store instead of leaving gibberish. */
    @Synchronized
    fun clearAll() {
        runCatching { persistence.transaction { persistence.clearAll() } }
    }

    private fun openOrDrop(
        partition: String,
        store: String,
        row: SealedLocalRecord,
    ): String? =
        try {
            open(row.sealedValue, aadRecord(partition, store, row.key))
        } catch (_: Exception) {
            // The key changed or the row was tampered with: it reads as a miss,
            // never as a plaintext fallback. Drop only that row.
            runCatching { persistence.deleteRecord(partition, store, row.key) }
            null
        }

    private fun decryptOutbox(partition: String, row: SealedOutboxRow): JSONObject? =
        try {
            JSONObject(open(row.sealedEntry, aadOutbox(partition, row.seq)))
        } catch (_: Exception) {
            // An unreadable row is dropped and reads as a miss, never as plaintext.
            runCatching { persistence.deleteOutboxRows(partition, listOf(row.seq)) }
            null
        }

    private fun seal(plain: String, aad: ByteArray): String =
        ENVELOPE_PREFIX + cipher.seal(plain, aad)

    private fun open(sealed: String, aad: ByteArray): String {
        require(sealed.startsWith(ENVELOPE_PREFIX)) { "not a sealed local store entry" }
        return cipher.open(sealed.removePrefix(ENVELOPE_PREFIX), aad)
    }

    private fun requireOutboxId(row: JSONObject): String {
        val id = row.optString("id", "")
        require(id.isNotEmpty() && id.length <= 200) { "outbox entry has no id" }
        return id
    }

    private fun outboxSeqOf(row: JSONObject, partition: String): Long {
        val existing = (row.opt("seq") as? Number)?.toLong()
        if (existing != null) {
            persistence.advanceOutboxSeq(partition, existing + 1)
            return existing
        }
        return persistence.allocateOutboxSeq(partition)
    }

    private fun outboxStatusOf(row: JSONObject): String =
        when (val status = row.optString("status", "pending")) {
            "pending", "failed", "dead" -> status
            else -> throw IllegalArgumentException("unknown outbox status")
        }

    private fun sequenceOf(value: Any?): Long? = (value as? Number)?.toLong()

    private fun keyForRow(partition: String, store: String, row: JSONObject): String? {
        val declared = keyPaths[partition]?.get(store)
        if (declared != null) {
            val value = row.opt(declared)
            if (value != null && value != JSONObject.NULL) return LocalStoreKeyCodec.encode(value)
        }
        for (field in FALLBACK_KEY_FIELDS) {
            if (row.has(field) && !row.isNull(field)) {
                return LocalStoreKeyCodec.encode(row.opt(field))
            }
        }
        return null
    }

    private fun isValidPartition(partition: String): Boolean = isValidPartitionName(partition)

    private fun isValidStoreName(store: String): Boolean = isValidStoreNameFor(store)

    private fun isValidRecordStore(store: String): Boolean =
        isValidStoreName(store) && store != OUTBOX_STORE

    private fun isValidKeyPath(path: String): Boolean = isValidKeyPathFor(path)

    private fun aadRecord(partition: String, store: String, key: String): ByteArray =
        "rr-local-store:v1\u0000$partition\u0000$store\u0000$key".toByteArray(Charsets.UTF_8)

    private fun aadOutbox(partition: String, seq: Long): ByteArray =
        "rr-local-store:v1\u0000$partition\u0000outbox\u0000$seq".toByteArray(Charsets.UTF_8)

    companion object {
        const val ENVELOPE_PREFIX = "sealed:v1:"
        private val PRODUCT_PATTERN = Regex("^[a-z0-9][a-z0-9-]*$")

        fun isValidPartitionName(partition: String): Boolean {
            if (partition.length > 200) return false
            val separator = partition.indexOf("__")
            if (separator <= 0 || separator > 64) return false
            val product = partition.substring(0, separator)
            val identity = partition.substring(separator + 2)
            if (!PRODUCT_PATTERN.matches(product)) return false
            return SensitiveReadCacheIdentity.isValid(identity)
        }

        fun isValidStoreNameFor(store: String): Boolean =
            store.isNotEmpty() &&
                store.length <= 100 &&
                store.none { it.code < 0x20 || it.code == 0x7f }

        fun isValidKeyPathFor(path: String): Boolean =
            path.isNotEmpty() && path.length <= 100 && path.none { it.code < 0x20 || it.code == 0x7f }
    }
}

/** Small wrapper so this package does not depend on the session cache's internals. */
internal object SensitiveReadCacheIdentity {
    fun isValid(identity: String): Boolean =
        com.royaraqamia.app.session.SensitiveReadCache.isValidIdentity(identity)
}

/** Canonical key encoding shared by rows, getOne and delete. */
internal object LocalStoreKeyCodec {
    fun encode(value: Any?): String? =
        when (value) {
            is String -> "s:$value"
            is Number -> "n:$value"
            is JSONArray -> "a:$value"
            else -> null
        }
}
