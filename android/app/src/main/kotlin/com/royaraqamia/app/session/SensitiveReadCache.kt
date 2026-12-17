package com.royaraqamia.app.session

/**
 * One durable screen read for the bundled shell's sensitive tier (ADR-0285,
 * #2584).
 *
 * The native store enforces the same contract the web's `readcache__<identity>`
 * IndexedDB store does: one entry per `(identity, key)`, a shape version that
 * makes a stale row a miss, a 30-day list window, 200 entries and 50 MiB per
 * identity with least-recently-used eviction down to 90%, and a 256 KiB ceiling
 * per entry. A sealed payload is `sealed:v1:<iv>:<ciphertext>`; the AES-GCM
 * associated data names the identity, key and version, so a ciphertext copied
 * to another entry is refused rather than opened.
 *
 * The store never holds or derives key material: the shared session key holder
 * (`rr-session-refresh`) is the only cipher, and a Keystore refusal drops the
 * write instead of falling back to plaintext. A row this build cannot open
 * clears that identity's sensitive rows and reads as a miss — the intended
 * result after a device-lock change or a restore to another phone.
 */
data class SensitiveCacheEntry(
    /** The entry's `data` value, serialized as JSON by the page. */
    val dataJson: String,
    val updatedAt: Long,
)

data class SensitiveCacheUsage(val count: Int, val bytes: Long)

/** One decrypted screen read the shell can paint before any page code runs. */
data class BootstrapEntry(
    val key: String,
    val version: Int,
    val dataJson: String,
    val updatedAt: Long,
)

/**
 * The bounded, versioned first-paint payload (#2609).
 *
 * It is built from the same sealed rows the member reads by key, and carries
 * the entries' stamps so the page can keep its stale marker and still replace
 * them with a fresher network answer. Nothing here is persisted: the sealed
 * store stays the source of truth and a sign-out clears it.
 */
data class BootstrapPayload(
    val schema: Int = SensitiveReadCache.BOOTSTRAP_SCHEMA,
    val identity: String,
    val generatedAt: Long,
    val entries: List<BootstrapEntry>,
)

data class SensitiveCacheRow(
    val identity: String,
    val key: String,
    val version: Int,
    val sealedPayload: String,
    val updatedAt: Long,
    val bytes: Int,
    val accessedAt: Long,
)

/** The app-private persistence behind [SensitiveReadCache]. */
interface SensitiveCacheStore {
    fun get(identity: String, key: String, version: Int): SensitiveCacheRow?

    /** Stores [row], replacing any previous version of the same identity and key. */
    fun put(row: SensitiveCacheRow)

    fun touch(identity: String, key: String, version: Int, accessedAt: Long)

    /** Removes every version of [key] in [identity]'s partition. */
    fun delete(identity: String, key: String)

    fun deleteIdentity(identity: String)

    fun deleteAll()

    fun rows(identity: String): List<SensitiveCacheRow>
}

/** One key holder adapter: the session cipher, with bound records for the cache. */
interface SharedKeyCipher : TokenCipher, ReadCacheCipher

/** A process-lifetime store, for tests and previews. */
class MemorySensitiveCacheStore : SensitiveCacheStore {
    private val rows = linkedMapOf<Triple<String, String, Int>, SensitiveCacheRow>()

    @Synchronized
    override fun get(identity: String, key: String, version: Int): SensitiveCacheRow? =
        rows[Triple(identity, key, version)]

    @Synchronized
    override fun put(row: SensitiveCacheRow) {
        rows.keys.removeAll { it.first == row.identity && it.second == row.key }
        rows[Triple(row.identity, row.key, row.version)] = row
    }

    @Synchronized
    override fun touch(identity: String, key: String, version: Int, accessedAt: Long) {
        val id = Triple(identity, key, version)
        val row = rows[id] ?: return
        rows[id] = row.copy(accessedAt = accessedAt)
    }

    @Synchronized
    override fun delete(identity: String, key: String) {
        rows.keys.removeAll { it.first == identity && it.second == key }
    }

    @Synchronized
    override fun deleteIdentity(identity: String) {
        rows.keys.removeAll { it.first == identity }
    }

    @Synchronized
    override fun deleteAll() {
        rows.clear()
    }

    @Synchronized
    override fun rows(identity: String): List<SensitiveCacheRow> =
        rows.values.filter { it.identity == identity }.sortedBy { it.accessedAt }
}

class SensitiveReadCache(
    private val store: SensitiveCacheStore,
    private val cipher: ReadCacheCipher,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    @Synchronized
    fun read(identity: String, key: String, version: Int, maxAgeMs: Long): SensitiveCacheEntry? {
        if (!isValidIdentity(identity) || !isValidKey(key) || version < 1) return null
        val row = store.get(identity, key, version) ?: return null
        val now = clock()
        if (maxAgeMs >= 0 && now - row.updatedAt > maxAgeMs) {
            store.delete(identity, key)
            return null
        }
        val plain =
            try {
                cipher.open(
                    requireEnvelope(row.sealedPayload),
                    associatedData(identity, key, version),
                )
            } catch (_: Exception) {
                // An unreadable blob (a lost or invalidated key, or a moved
                // ciphertext) drops the identity's tier and reads as a miss.
                store.deleteIdentity(identity)
                return null
            }
        store.touch(identity, key, version, now)
        return SensitiveCacheEntry(plain, row.updatedAt)
    }

    @Synchronized
    fun write(
        identity: String,
        key: String,
        version: Int,
        dataJson: String,
        updatedAt: Long,
    ): Boolean {
        if (!isValidIdentity(identity) || !isValidKey(key) || version < 1) return false
        if (updatedAt < 0) return false
        val bytes = dataJson.toByteArray(Charsets.UTF_8).size
        if (bytes > MAX_ENTRY_BYTES) return false

        val sealedPayload =
            try {
                ENVELOPE_PREFIX +
                    cipher.seal(dataJson, associatedData(identity, key, version))
            } catch (_: Exception) {
                // No plaintext fallback: the write is dropped and the page keeps
                // its memory copy. The next boot asks the network again.
                return false
            }

        val now = clock()
        store.put(
            SensitiveCacheRow(
                identity = identity,
                key = key,
                version = version,
                sealedPayload = sealedPayload,
                updatedAt = updatedAt,
                bytes = bytes,
                accessedAt = now,
            )
        )
        enforceBounds(identity, keepKey = key, keepVersion = version)
        return true
    }

    @Synchronized
    fun remove(identity: String, key: String) {
        if (!isValidIdentity(identity) || !isValidKey(key)) return
        store.delete(identity, key)
    }

    @Synchronized
    fun clearIdentity(identity: String) {
        if (!isValidIdentity(identity)) return
        store.deleteIdentity(identity)
    }

    @Synchronized
    fun clearAll() {
        store.deleteAll()
    }

    @Synchronized
    fun usage(identity: String): SensitiveCacheUsage {
        if (!isValidIdentity(identity)) return SensitiveCacheUsage(0, 0)
        val rows = store.rows(identity)
        return SensitiveCacheUsage(rows.size, rows.sumOf { it.bytes.toLong() })
    }

    /**
     * The bounded first-paint payload for [identity] (#2609).
     *
     * Rows are walked most-recently-accessed first, past the same expiry and
     * shape rules as [read], and the walk stops at the entry or byte ceiling so
     * a large partition cannot turn a cold start into a long decrypt. An
     * unreadable row clears the identity's tier through [read] and reads as a
     * miss, never as plaintext.
     */
    @Synchronized
    fun bootstrap(
        identity: String,
        maxAgeMs: Long = MAX_AGE_MS,
        now: Long = clock(),
    ): BootstrapPayload? {
        if (!isValidIdentity(identity)) return null
        val entries = mutableListOf<BootstrapEntry>()
        var bytes = 0
        for (row in store.rows(identity).sortedByDescending { it.accessedAt }) {
            if (entries.size >= MAX_BOOTSTRAP_ENTRIES) break
            val entry = read(identity, row.key, row.version, maxAgeMs) ?: continue
            val size = entry.dataJson.toByteArray(Charsets.UTF_8).size
            if (bytes + size > MAX_BOOTSTRAP_BYTES) break
            bytes += size
            entries.add(BootstrapEntry(row.key, row.version, entry.dataJson, entry.updatedAt))
        }
        return BootstrapPayload(
            identity = identity,
            generatedAt = now,
            entries = entries,
        )
    }

    /** Drops entries past the list window, keeping live keys and identity facts. */
    @Synchronized
    fun prune(
        identity: String,
        maxAgeMs: Long = MAX_AGE_MS,
        keep: Set<String> = emptySet(),
        now: Long = clock(),
    ): Int {
        if (!isValidIdentity(identity)) return 0
        var dropped = 0
        for (row in store.rows(identity)) {
            if (maxAgeMs >= 0 && now - row.updatedAt > maxAgeMs &&
                row.key !in keep &&
                !isIdentityFactKey(row.key)
            ) {
                store.delete(identity, row.key)
                dropped += 1
            }
        }
        return dropped
    }

    private fun enforceBounds(identity: String, keepKey: String, keepVersion: Int) {
        val rows = store.rows(identity)
        var count = rows.size
        var total = rows.sumOf { it.bytes.toLong() }
        if (count <= MAX_ENTRIES && total <= MAX_BYTES) return

        val targetEntries = (MAX_ENTRIES * EVICT_TO).toInt()
        val targetBytes = (MAX_BYTES * EVICT_TO).toLong()
        for (row in rows.sortedWith(compareBy<SensitiveCacheRow> { it.accessedAt }.thenBy { it.key })) {
            if (count <= targetEntries && total <= targetBytes) break
            if (row.key == keepKey && row.version == keepVersion) continue
            store.delete(row.identity, row.key)
            count -= 1
            total -= row.bytes
        }
    }

    private fun requireEnvelope(sealed: String): String {
        require(sealed.startsWith(ENVELOPE_PREFIX)) { "not a sealed read cache entry" }
        return sealed.removePrefix(ENVELOPE_PREFIX)
    }

    companion object {
        const val MAX_ENTRIES = 200
        const val MAX_BYTES = 50L * 1024L * 1024L
        const val MAX_ENTRY_BYTES = 256 * 1024
        const val MAX_BOOTSTRAP_ENTRIES = 24
        const val MAX_BOOTSTRAP_BYTES = 384 * 1024
        const val BOOTSTRAP_SCHEMA = 1
        const val MAX_AGE_MS = 30L * 24L * 60L * 60L * 1000L
        const val IDENTITY_FACT_PREFIX = "assistant:"
        const val ENVELOPE_PREFIX = "sealed:v1:"
        private const val EVICT_TO = 0.9

        fun isIdentityFactKey(key: String): Boolean = key.startsWith(IDENTITY_FACT_PREFIX)

        fun associatedData(identity: String, key: String, version: Int): ByteArray =
            "rr-read-cache:v1\u0000$identity\u0000$key\u0000$version".toByteArray(Charsets.UTF_8)

        fun isValidIdentity(identity: String): Boolean =
            identity == "guest" ||
                (identity.startsWith("user:") &&
                    identity.length > "user:".length &&
                    identity.length <= 160 &&
                    identity.none { it.code <= 0x20 || it.code == 0x7f })

        fun isValidKey(key: String): Boolean =
            key.isNotEmpty() &&
                key.length <= 240 &&
                key.none { it.code < 0x20 || it.code == 0x7f }
    }
}
