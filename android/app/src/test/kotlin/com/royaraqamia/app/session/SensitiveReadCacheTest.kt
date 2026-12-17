package com.royaraqamia.app.session

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test


/**
 * The native sensitive-read store and shared holder (#2584, ADR-0285).
 *
 * The JVM has no AndroidKeyStore, so a reversible fake cipher holds the crypto
 * boundary: AAD mismatch, a key-loss refusal, a refused seal and rotation are
 * tested as rules over [SensitiveReadCache] and [SessionKeyHolder].
 */
class SensitiveReadCacheTest {
    private class FakeCipher(
        var key: String = "key-1",
        var refuseSeal: Boolean = false,
    ) : SharedKeyCipher {
        private fun bound(associatedData: ByteArray): String =
            Base64.getEncoder().encodeToString(associatedData)

        private fun seal(plain: String, aad: String): String =
            "$key|$aad|${Base64.getEncoder().encodeToString(plain.toByteArray(Charsets.UTF_8))}"

        private fun open(sealed: String, aad: String): String {
            val parts = sealed.split('|')
            require(parts.size == 3) { "not a fake sealed value" }
            require(parts[0] == key) { "key is gone" }
            require(parts[1] == aad) { "associated data mismatch" }
            return String(Base64.getDecoder().decode(parts[2]), Charsets.UTF_8)
        }

        override fun seal(plainToken: String): String = seal(plainToken, "token")

        override fun open(sealedToken: String): String = open(sealedToken, "token")

        override fun seal(plainText: String, associatedData: ByteArray): String {
            if (refuseSeal) throw IllegalStateException("provider refused")
            return seal(plainText, bound(associatedData))
        }

        override fun open(sealed: String, associatedData: ByteArray): String =
            open(sealed, bound(associatedData))
    }

    private class MapStorage : KeyValueStorage {
        val values = mutableMapOf<String, String>()

        override fun read(key: String): String? = values[key]

        override fun write(key: String, value: String) {
            values[key] = value
        }

        override fun remove(key: String) {
            values.remove(key)
        }
    }

    private class Clock(var now: Long = 1_000) {
        fun read(): Long = now
    }

    private fun newCache(
        store: SensitiveCacheStore = MemorySensitiveCacheStore(),
        cipher: FakeCipher = FakeCipher(),
        clock: Clock = Clock(),
    ): SensitiveReadCache = SensitiveReadCache(store, cipher) { clock.read() }

    @Test
    fun `round-trips an entry with its own stamp and byte size`() {
        val store = MemorySensitiveCacheStore()
        val cache = newCache(store = store)

        assertTrue(cache.write("user:u1", "account:memory", 1, """{"facts":[]}""", 123))

        val entry = cache.read("user:u1", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS)
        assertEquals("""{"facts":[]}""", entry?.dataJson)
        assertEquals(123L, entry?.updatedAt)
        assertEquals(
            """{"facts":[]}""".toByteArray().size.toLong(),
            cache.usage("user:u1").bytes,
        )
        val row = checkNotNull(store.get("user:u1", "account:memory", 1))
        assertTrue(row.sealedPayload.startsWith(SensitiveReadCache.ENVELOPE_PREFIX))
    }

    @Test
    fun `a version change or an expired copy is a miss and drops the row`() {
        val clock = Clock(10_000)
        val cache = newCache(clock = clock)
        cache.write("guest", "screen", 1, "data", 1)

        assertNull(cache.read("guest", "screen", 2, SensitiveReadCache.MAX_AGE_MS))
        assertNull(cache.read("guest", "screen", 1, 100))
        assertEquals(0, cache.usage("guest").count)
    }

    @Test
    fun `a ciphertext moved to another key fails its AAD and clears the identity`() {
        val store = MemorySensitiveCacheStore()
        val cache = newCache(store = store)
        cache.write("user:u1", "account:memory", 1, "secret", 1)
        cache.write("user:u1", "notifications:list", 1, "rows", 2)
        cache.write("user:u2", "account:memory", 1, "other", 3)

        val row = checkNotNull(store.get("user:u1", "account:memory", 1))
        store.put(row.copy(key = "mcp:connections"))

        assertNull(cache.read("user:u1", "mcp:connections", 1, SensitiveReadCache.MAX_AGE_MS))
        assertEquals("the identity's rows are cleared", 0, cache.usage("user:u1").count)
        assertEquals("another identity's partition survives", 1, cache.usage("user:u2").count)
    }

    @Test
    fun `a refused seal drops the write without plaintext`() {
        val store = MemorySensitiveCacheStore()
        val cipher = FakeCipher(refuseSeal = true)
        val cache = newCache(store = store, cipher = cipher)

        assertFalse(cache.write("user:u1", "account:memory", 1, "secret", 1))
        assertEquals(0, cache.usage("user:u1").count)
        assertNull(store.get("user:u1", "account:memory", 1))
    }

    @Test
    fun `key loss clears that identity's rows on the next read`() {
        val store = MemorySensitiveCacheStore()
        val cipher = FakeCipher()
        val cache = newCache(store = store, cipher = cipher)
        cache.write("user:u1", "account:memory", 1, "secret", 1)
        cache.write("user:u1", "notifications:list", 1, "rows", 2)
        cache.write("guest", "account:memory", 1, "guest", 3)

        cipher.key = "key-2"

        assertNull(cache.read("user:u1", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS))
        assertEquals(0, cache.usage("user:u1").count)
        assertEquals(1, cache.usage("guest").count)
    }

    @Test
    fun `an entry over the per-entry ceiling is refused`() {
        val cache = newCache()
        val huge = "x".repeat(SensitiveReadCache.MAX_ENTRY_BYTES + 1)

        assertFalse(cache.write("user:u1", "account:memory", 1, huge, 1))
        assertTrue(cache.write("user:u1", "account:memory", 1, "ok", 1))
    }

    @Test
    fun `the 200-entry ceiling evicts least-recently-accessed rows to 90 percent`() {
        val store = MemorySensitiveCacheStore()
        val clock = Clock()
        val cache = newCache(store = store, clock = clock)
        for (index in 0 until SensitiveReadCache.MAX_ENTRIES) {
            clock.now += 1
            cache.write("user:u1", "entry-${index.toString().padStart(3, '0')}", 1, "d$index", 1)
        }

        cache.read("user:u1", "entry-000", 1, SensitiveReadCache.MAX_AGE_MS)
        clock.now += 1
        cache.write("user:u1", "entry-over", 1, "new", 1)

        assertEquals((SensitiveReadCache.MAX_ENTRIES * 0.9).toInt(), cache.usage("user:u1").count)
        assertNotNull(cache.read("user:u1", "entry-000", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNull(cache.read("user:u1", "entry-001", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("user:u1", "entry-over", 1, SensitiveReadCache.MAX_AGE_MS))
    }

    @Test
    fun `prune drops old list entries but keeps identity facts and live keys`() {
        val clock = Clock(100_000)
        val cache = newCache(clock = clock)
        val old = 1L
        cache.write("user:u1", "stale", 1, "stale", old)
        cache.write("user:u1", "assistant:general", 1, "face", old)
        cache.write("user:u1", "current", 1, "live", old)
        cache.write("user:u1", "fresh", 1, "fresh", 100_000)

        val dropped =
            cache.prune(
                "user:u1",
                maxAgeMs = 1_000,
                keep = setOf("current"),
                now = 100_000,
            )

        assertEquals(1, dropped)
        assertEquals(3, cache.usage("user:u1").count)
        assertNull(cache.read("user:u1", "stale", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("user:u1", "assistant:general", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("user:u1", "current", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("user:u1", "fresh", 1, SensitiveReadCache.MAX_AGE_MS))
    }

    @Test
    fun `bootstrap returns bounded recent entries for one identity only`() {
        val clock = Clock(10_000)
        val cache = newCache(clock = clock)
        cache.write("user:u1", "old", 1, "old", 1)
        clock.now = 20_000
        cache.write("user:u1", "fresh", 2, """{"ok":true}""", 15_000)
        cache.write("user:u2", "other", 1, "other", 15_000)

        val first = cache.bootstrap("user:u1", maxAgeMs = SensitiveReadCache.MAX_AGE_MS, now = 20_000)
        val payload = checkNotNull(first)
        assertEquals(SensitiveReadCache.BOOTSTRAP_SCHEMA, payload.schema)
        assertEquals("user:u1", payload.identity)
        assertEquals(listOf("fresh", "old"), payload.entries.map { it.key })
        assertEquals(2, payload.entries.first().version)
        assertEquals(15_000L, payload.entries.first().updatedAt)
        assertEquals("""{"ok":true}""", payload.entries.first().dataJson)
        assertTrue(payload.entries.none { it.dataJson.contains("sealed:v1") })

        val bounded = checkNotNull(cache.bootstrap("user:u1", maxAgeMs = 1_000, now = 20_000))
        assertTrue(bounded.entries.isEmpty())
        assertNull(cache.bootstrap("not-an-identity"))
    }

    @Test
    fun `bootstrap stops at the entry ceiling`() {
        val cache = newCache()
        for (index in 0 until SensitiveReadCache.MAX_BOOTSTRAP_ENTRIES + 3) {
            cache.write("user:u1", "k-${index.toString().padStart(2, '0')}", 1, "d", index.toLong())
        }
        val payload = checkNotNull(cache.bootstrap("user:u1", maxAgeMs = SensitiveReadCache.MAX_AGE_MS))
        assertEquals(SensitiveReadCache.MAX_BOOTSTRAP_ENTRIES, payload.entries.size)
    }

    @Test
    fun `identities are separate partitions for remove and clear`() {
        val cache = newCache()
        cache.write("guest", "account:memory", 1, "guest", 1)
        cache.write("user:u1", "account:memory", 1, "u1", 1)
        cache.write("user:u2", "account:memory", 1, "u2", 1)

        cache.remove("user:u1", "account:memory")
        assertNull(cache.read("user:u1", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("user:u2", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS))

        cache.clearIdentity("user:u2")
        assertNull(cache.read("user:u2", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS))
        assertNotNull(cache.read("guest", "account:memory", 1, SensitiveReadCache.MAX_AGE_MS))

        cache.clearAll()
        assertEquals(0, cache.usage("guest").count)
    }

    @Test
    fun `rotation re-seals auth blobs and discards the sensitive cache`() {
        val storage = MapStorage()
        val holder = SessionKeyHolder(storage, FakeCipher("old"))
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), holder)
        holder.attachCache(cache)
        val refresh = EncryptedTokenStore(storage, holder)
        val pending =
            EncryptedTokenStore(storage, holder, key = SessionKeyHolder.PENDING_PKCE_KEY)
        refresh.write("refresh-1")
        pending.write("verifier-1")
        cache.write("user:u1", "account:memory", 1, "secret", 1)
        val oldRefresh = storage.read(EncryptedTokenStore.REFRESH_TOKEN_KEY)

        val result = holder.rotate(FakeCipher("new"))

        assertEquals(KeyRotationResult(authBlobsPreserved = 2, authBlobsDropped = 0), result)
        assertEquals("refresh-1", refresh.read())
        assertEquals("verifier-1", pending.read())
        assertEquals(0, cache.usage("user:u1").count)
        assertTrue("the re-sealed blob is under the new key", storage.read(EncryptedTokenStore.REFRESH_TOKEN_KEY) != oldRefresh)
        assertFalse(
            "the old key cannot open the re-sealed blob",
            runCatching {
                FakeCipher("old").open(
                    checkNotNull(storage.read(EncryptedTokenStore.REFRESH_TOKEN_KEY))
                )
            }.isSuccess,
        )
    }

    @Test
    fun `rotation drops unreadable auth blobs and clears the whole cache`() {
        val storage = MapStorage()
        storage.values[EncryptedTokenStore.REFRESH_TOKEN_KEY] = "written-by-a-lost-key"
        val holder = SessionKeyHolder(storage, FakeCipher("old"))
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), holder)
        holder.attachCache(cache)
        cache.write("user:u1", "account:memory", 1, "secret", 1)
        cache.write("guest", "account:memory", 1, "guest", 1)

        val result = holder.rotate(FakeCipher("new"))

        assertEquals(KeyRotationResult(authBlobsPreserved = 0, authBlobsDropped = 1), result)
        assertNull(storage.read(EncryptedTokenStore.REFRESH_TOKEN_KEY))
        assertEquals(0, cache.usage("user:u1").count)
        assertEquals(0, cache.usage("guest").count)
    }
}
