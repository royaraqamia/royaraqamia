package com.royaraqamia.app.shell

import com.royaraqamia.app.session.MemorySensitiveCacheStore
import com.royaraqamia.app.session.ReadCacheCipher
import com.royaraqamia.app.session.SensitiveReadCache
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The origin-restricted bridge over the native sensitive store (#2584).
 *
 * The WebView is not available on the JVM, so the bridge's pure [handle] and
 * its asynchronous `call` shape are held to the contract: the bundled origin is
 * required, identity/key/version and payload limits are validated, and only the
 * requested decrypted entry is returned.
 */
class ShellReadCacheBridgeTest {
    private class ReversibleCipher(
        var key: String = "k1",
        var refuseSeal: Boolean = false,
    ) : ReadCacheCipher {
        private fun bound(aad: ByteArray): String =
            Base64.getEncoder().encodeToString(aad)

        override fun seal(plainText: String, associatedData: ByteArray): String {
            if (refuseSeal) throw IllegalStateException("refused")
            val plain = Base64.getEncoder().encodeToString(plainText.toByteArray(Charsets.UTF_8))
            return "$key|${bound(associatedData)}|$plain"
        }

        override fun open(sealed: String, associatedData: ByteArray): String {
            val parts = sealed.split('|')
            require(parts.size == 3)
            require(parts[0] == key)
            require(parts[1] == bound(associatedData))
            return String(Base64.getDecoder().decode(parts[2]), Charsets.UTF_8)
        }
    }

    private var purge = """{"status":"pending","attempts":0,"error":null,"completedAt":null}"""

    private fun bridge(
        cache: SensitiveReadCache,
        allowed: Boolean = true,
        emitted: MutableList<String> = mutableListOf(),
    ): ShellReadCacheBridge =
        ShellReadCacheBridge(
            cache = cache,
            emit = { script -> emitted.add(script) },
            purgeStatusJson = { purge },
            recordPurge = { raw ->
                val body = JSONObject(raw)
                purge =
                    JSONObject()
                        .put("status", if (body.optBoolean("ok", false)) "done" else "failed")
                        .put("attempts", 1)
                        .put("error", if (body.optBoolean("ok", false)) JSONObject.NULL else body.optString("error"))
                        .put("completedAt", if (body.optBoolean("ok", false)) 1234 else JSONObject.NULL)
                        .toString()
            },
            bundledOrigin = { allowed },
        )

    private fun result(raw: String): JSONObject = JSONObject(raw)

    @Test
    fun `a call from outside the bundled origin is refused`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        cache.write("user:u1", "account:memory", 1, "secret", 1)
        val bridge = bridge(cache, allowed = false)

        val refused = result(bridge.handle("usage", JSONObject().put("identity", "user:u1").toString()))

        assertFalse(refused.getBoolean("ok"))
        assertEquals("forbidden", refused.getString("reason"))
        assertEquals("pending", JSONObject(bridge.purgeStatus()).getString("status"))
    }

    @Test
    fun `store and read round-trip one entry and never expose raw ciphertext`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        val bridge = bridge(cache)
        val payload =
            JSONObject()
                .put("identity", "user:u1")
                .put("key", "account:memory")
                .put("version", 1)
                .put("updatedAt", 55)
                .put("data", """{"facts":["a"]}""")
                .toString()

        val stored = result(bridge.handle("store", payload))
        assertTrue(stored.getBoolean("ok"))
        assertTrue(stored.getBoolean("stored"))

        val read =
            result(
                bridge.handle(
                    "read",
                    JSONObject()
                        .put("identity", "user:u1")
                        .put("key", "account:memory")
                        .put("version", 1)
                        .put("maxAgeMs", JSONObject.NULL)
                        .toString(),
                )
            )
        assertTrue(read.getBoolean("ok"))
        assertEquals("""{"facts":["a"]}""", read.getJSONObject("entry").getString("data"))
        assertEquals(55L, read.getJSONObject("entry").getLong("updatedAt"))
        assertFalse("no ciphertext in the answer", read.toString().contains("sealed:v1"))

        val wrongVersion =
            result(
                bridge.handle(
                    "read",
                    JSONObject()
                        .put("identity", "user:u1")
                        .put("key", "account:memory")
                        .put("version", 2)
                        .toString(),
                )
            )
        assertTrue(wrongVersion.getBoolean("ok"))
        assertEquals(JSONObject.NULL, wrongVersion.get("entry"))
    }

    @Test
    fun `invalid identity, key, version and oversized data are refused`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        val bridge = bridge(cache)

        for (payload in listOf(
            JSONObject().put("identity", "user:").put("key", "k").put("version", 1),
            JSONObject().put("identity", "user:u1").put("key", "").put("version", 1),
            JSONObject().put("identity", "user:u1").put("key", "k").put("version", 0),
            JSONObject().put("identity", "other").put("key", "k").put("version", 1),
        )) {
            val refused = result(bridge.handle("read", payload.toString()))
            assertFalse(refused.getBoolean("ok"))
            assertEquals("invalid", refused.getString("reason"))
        }

        val huge =
            JSONObject()
                .put("identity", "user:u1")
                .put("key", "k")
                .put("version", 1)
                .put("updatedAt", 1)
                .put("data", "x".repeat(SensitiveReadCache.MAX_ENTRY_BYTES + 1))
                .toString()
        val stored = result(bridge.handle("store", huge))
        assertTrue(stored.getBoolean("ok"))
        assertFalse(stored.getBoolean("stored"))
        assertEquals("too_large", stored.getString("reason"))
        assertEquals(0, cache.usage("user:u1").count)

        assertEquals("invalid", result(bridge.handle("read", "{not json")).getString("reason"))
        assertEquals("unknown_method", result(bridge.handle("inspect", "{}")).getString("reason"))
    }

    @Test
    fun `a refused seal is reported without writing and never falls back`() {
        val cipher = ReversibleCipher(refuseSeal = true)
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), cipher)
        val bridge = bridge(cache)
        val stored =
            result(
                bridge.handle(
                    "store",
                    JSONObject()
                        .put("identity", "user:u1")
                        .put("key", "account:memory")
                        .put("version", 1)
                        .put("updatedAt", 1)
                        .put("data", "secret")
                        .toString(),
                )
            )

        assertTrue(stored.getBoolean("ok"))
        assertFalse(stored.getBoolean("stored"))
        assertEquals("refused", stored.getString("reason"))
        assertEquals(0, cache.usage("user:u1").count)
    }

    @Test
    fun `usage, prune, remove and clear are address-bound and validated`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        val bridge = bridge(cache)
        for ((index, key) in listOf("one", "two", "assistant:general").withIndex()) {
            bridge.handle(
                "store",
                JSONObject()
                    .put("identity", "user:u1")
                    .put("key", key)
                    .put("version", 1)
                    .put("updatedAt", index.toLong())
                    .put("data", "d")
                    .toString(),
            )
        }
        val usage =
            result(bridge.handle("usage", JSONObject().put("identity", "user:u1").toString()))
        assertEquals(3, usage.getInt("count"))
        assertEquals(3L, usage.getLong("bytes"))

        val pruned =
            result(
                bridge.handle(
                    "prune",
                    JSONObject()
                        .put("identity", "user:u1")
                        .put("maxAgeMs", 100)
                        .put("keep", org.json.JSONArray().put("two"))
                        .put("now", 10_000)
                        .toString(),
                )
            )
        assertEquals(1, pruned.getInt("dropped"))
        assertEquals(2, cache.usage("user:u1").count)

        assertTrue(
            result(
                bridge.handle(
                    "remove",
                    JSONObject().put("identity", "user:u1").put("key", "two").toString(),
                )
            ).getBoolean("ok")
        )
        assertNull(cache.read("user:u1", "two", 1, SensitiveReadCache.MAX_AGE_MS))

        assertTrue(
            result(
                bridge.handle(
                    "clearIdentity",
                    JSONObject().put("identity", "user:u1").toString(),
                )
            ).getBoolean("ok")
        )
        assertEquals(0, cache.usage("user:u1").count)
    }

    @Test
    fun `boot payload is identity-scoped, bounded and carries no ciphertext`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        cache.write("user:u1", "account:memory", 1, """{"facts":[]}""", 55)
        cache.write("user:u2", "account:memory", 1, "other", 55)
        val bridge = bridge(cache)

        val answer =
            result(
                bridge.handle(
                    "bootPayload",
                    JSONObject()
                        .put("identity", "user:u1")
                        .put("maxAgeMs", JSONObject.NULL)
                        .toString(),
                )
            )
        assertTrue(answer.getBoolean("ok"))
        val payload = answer.getJSONObject("payload")
        assertEquals(SensitiveReadCache.BOOTSTRAP_SCHEMA, payload.getInt("schema"))
        assertEquals("user:u1", payload.getString("identity"))
        val entries = payload.getJSONArray("entries")
        assertEquals(1, entries.length())
        val entry = entries.getJSONObject(0)
        assertEquals("account:memory", entry.getString("key"))
        assertEquals(1, entry.getInt("version"))
        assertEquals("""{"facts":[]}""", entry.getString("data"))
        assertEquals(55L, entry.getLong("updatedAt"))
        assertFalse(answer.toString().contains("sealed:v1"))
        assertFalse(answer.toString().contains("other"))

        val invalid =
            result(bridge.handle("bootPayload", JSONObject().put("identity", "other").toString()))
        assertFalse(invalid.getBoolean("ok"))
        assertEquals("invalid", invalid.getString("reason"))
    }

    @Test
    fun `purge state and record purge move the shell state`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        val bridge = bridge(cache)

        val initial = result(bridge.handle("purgeState", "{}"))
        assertTrue(initial.getBoolean("ok"))
        assertEquals("pending", initial.getJSONObject("state").getString("status"))

        val recorded =
            result(
                bridge.handle(
                    "recordPurge",
                    JSONObject().put("ok", true).toString(),
                )
            )
        assertEquals("done", recorded.getJSONObject("state").getString("status"))
        assertEquals("done", JSONObject(bridge.purgeStatus()).getString("status"))
    }

    @Test
    fun `call answers asynchronously through the callback with the requested id`() {
        val cache = SensitiveReadCache(MemorySensitiveCacheStore(), ReversibleCipher())
        val emitted = mutableListOf<String>()
        val bridge = bridge(cache, emitted = emitted)
        val payload = JSONObject().put("identity", "user:u1").toString()
        bridge.call("cache-1", "usage", payload)
        // Poll briefly without blocking the dispatcher; the callback is emitted
        // from the IO coroutine once handle() returns.
        val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(2)
        while (emitted.isEmpty() && System.nanoTime() < deadline) {
            Thread.sleep(10)
        }
        assertTrue(emitted.isNotEmpty())
        assertTrue(emitted.single().contains("__royaReadCacheCallback"))
        assertTrue(emitted.single().contains("\"cache-1\""))
        bridge.close()
    }
}
