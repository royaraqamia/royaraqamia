package com.royaraqamia.app.store.local

import com.royaraqamia.app.session.ReadCacheCipher
import com.royaraqamia.app.store.outbox.OutboxRules
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The unified encrypted Local Store (#2620, Phase 1).
 *
 * The JVM has no AndroidKeyStore, so a reversible fake cipher holds the crypto
 * boundary: AAD binding, a refused seal, key loss and the sealed-at-rest
 * invariant are tested over [EncryptedLocalStore] and [MemoryLocalStorePersistence].
 */
class EncryptedLocalStoreTest {
    private class FakeCipher(
        var key: String = "k1",
        var refuseSeal: Boolean = false,
    ) : ReadCacheCipher {
        private fun bound(aad: ByteArray): String = Base64.getEncoder().encodeToString(aad)

        override fun seal(plainText: String, associatedData: ByteArray): String {
            if (refuseSeal) throw IllegalStateException("provider refused")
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

    private val partition = "notes__user:u1"

    private fun store(
        persistence: LocalStorePersistence = MemoryLocalStorePersistence(),
        cipher: FakeCipher = FakeCipher(),
    ): EncryptedLocalStore =
        EncryptedLocalStore(persistence, cipher).apply {
            registerKeyPaths(partition, mapOf("notes" to "clientId", "meta" to "key"))
        }

    private fun intent(id: String = "intent-1", body: String = "secret body"): JSONObject =
        JSONObject()
            .put("id", id)
            .put("entity", "note")
            .put("type", "note.create")
            .put("payload", JSONObject().put("clientId", "n1").put("body", body))
            .put("createdAt", 10L)
            .put("attempts", 0)
            .put("status", "pending")
            .put("lastError", JSONObject.NULL)
            .put("nextAttemptAt", 0L)

    private fun put(store: String, row: JSONObject): JSONObject =
        JSONObject().put("store", store).put("put", row)

    @Test
    fun `commits a row, its sealed envelope and its Outbox intent together`() {
        val persistence = MemoryLocalStorePersistence()
        val store = store(persistence)
        val row =
            JSONObject()
                .put("clientId", "n1")
                .put("id", "n1")
                .put("body", "secret body")
                .put("updatedAt", "2026-01-01T00:00:00Z")

        val committed =
            store.commitChanges(
                partition,
                JSONArray().put(put("notes", row)),
                intent(),
            )

        assertTrue(committed)
        assertEquals("secret body", store.getOne(partition, "notes", "n1")?.getString("body"))
        assertEquals(1, store.readAll(partition, "notes").size)

        val queued = store.getOutbox(partition, 0, null)
        assertEquals(1, queued.size)
        assertEquals(1L, queued[0].getLong("seq"))
        assertEquals("note.create", queued[0].getString("type"))

        val storedRecord = checkNotNull(persistence.getRecord(partition, "notes", "s:n1"))
        assertTrue(storedRecord.sealedValue.startsWith(EncryptedLocalStore.ENVELOPE_PREFIX))
        assertFalse(storedRecord.sealedValue.contains("secret body"))
        val storedOutbox = checkNotNull(persistence.getOutboxRow(partition, 1))
        assertTrue(storedOutbox.sealedEntry.startsWith(EncryptedLocalStore.ENVELOPE_PREFIX))
        assertFalse(storedOutbox.sealedEntry.contains("secret body"))
    }

    @Test
    fun `replaces a queued singleton intent atomically with its row`() {
        val store = store()
        val position = JSONObject().put("key", "current").put("surah", 1).put("ayah", 1)
        val first =
            JSONObject()
                .put("id", "p1")
                .put("entity", "position")
                .put("type", "position.set")
                .put("payload", JSONObject().put("ayah", 1))
                .put("createdAt", 1L)
                .put("attempts", 0)
                .put("status", "pending")
                .put("lastError", JSONObject.NULL)
                .put("nextAttemptAt", 0L)
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray().put(put("readingPosition", position)),
                first,
            )
        )
        val second =
            JSONObject(first.toString())
                .put("id", "p2")
                .put("payload", JSONObject().put("ayah", 2))
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray().put(put("readingPosition", position.put("ayah", 2))),
                second,
                listOf("position.set"),
            )
        )

        assertEquals(2, store.getOne(partition, "readingPosition", "current")?.getInt("ayah"))
        val queued = store.getOutbox(partition, 0, null)
        assertEquals(1, queued.size)
        assertEquals(2, queued[0].getJSONObject("payload").getInt("ayah"))
    }

    @Test
    fun `replacing the only queued intent passes the pending cap`() {
        val store = store()
        repeat(OutboxRules.MAX_PENDING - 1) { index ->
            assertTrue(
                store.commitChanges(
                    partition,
                    JSONArray(),
                    intent("intent-$index").put("type", "probe.create"),
                )
            )
        }
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray(),
                intent("intent-old").put("type", "position.set"),
            )
        )
        val next = intent("intent-next").put("type", "position.set")
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray().put(put("readingPosition", JSONObject().put("key", "current").put("ayah", 9))),
                next,
                listOf("position.set"),
            )
        )
        val queued = store.getOutbox(partition, 0, null)
        assertEquals(OutboxRules.MAX_PENDING, queued.size)
        assertEquals("intent-next", queued.last().getString("id"))
    }

    @Test
    fun `falls back to key, id or clientId when no key path was registered`() {
        val store = EncryptedLocalStore(MemoryLocalStorePersistence(), FakeCipher())
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray()
                    .put(put("notes", JSONObject().put("clientId", "n1").put("body", "a")))
                    .put(put("meta", JSONObject().put("key", "syncCursor").put("value", "c"))),
            )
        )
        assertEquals("a", store.getOne(partition, "notes", "n1")?.getString("body"))
        assertEquals("c", store.getOne(partition, "meta", "syncCursor")?.getString("value"))
    }

    @Test
    fun `refuses a write at the pending cap, leaving neither row nor intent`() {
        val store = store()
        val entries = JSONArray()
        repeat(200) { index ->
            entries.put(intent("seed-$index").put("seq", index + 1L))
        }
        assertTrue(store.putOutboxEntries(partition, entries))
        assertEquals(200, store.countOutbox(partition, "pending"))

        val refused =
            store.commitChanges(
                partition,
                JSONArray().put(put("notes", JSONObject().put("clientId", "refused"))),
                intent("new-intent"),
            )

        assertFalse(refused)
        assertNull(store.getOne(partition, "notes", "refused"))
        assertEquals(200, store.getOutbox(partition, 0, null).size)
    }

    @Test
    fun `outbox pages preserve order, update in place, delete and never reuse seq`() {
        val store = store()
        val entries = JSONArray()
        repeat(3) { index ->
            entries.put(intent("intent-${index + 1}").put("seq", index + 1L))
        }
        assertTrue(store.putOutboxEntries(partition, entries))

        assertEquals(listOf("intent-2"), store.getOutbox(partition, 1, 1).map { it.getString("id") })
        assertTrue(store.patchOutboxEntry(partition, 2, 3, "failed", "boom", 99L))
        val patched = checkNotNull(store.getOutboxEntry(partition, 2))
        assertEquals(3, patched.getInt("attempts"))
        assertEquals("failed", patched.getString("status"))
        assertEquals("boom", patched.getString("lastError"))
        assertEquals(99L, patched.getLong("nextAttemptAt"))

        assertTrue(store.deleteOutboxEntries(partition, listOf(3L)))
        val next = intent("intent-4")
        assertTrue(
            store.commitChanges(
                partition,
                JSONArray().put(put("notes", JSONObject().put("clientId", "n2"))),
                next,
            )
        )
        val ids = store.getOutbox(partition, 0, null).map { it.getString("id") }
        assertEquals(listOf("intent-1", "intent-2", "intent-4"), ids)
        assertEquals(4L, store.getOutboxEntry(partition, 4)?.getLong("seq"))
    }

    @Test
    fun `clear empties the named stores and the Outbox together`() {
        val store = store()
        store.commitChanges(
            partition,
            JSONArray()
                .put(put("notes", JSONObject().put("clientId", "n1")))
                .put(put("meta", JSONObject().put("key", "c").put("value", "x"))),
            intent(),
        )
        assertTrue(store.clear(partition, listOf("notes", "meta", "outbox")))
        assertTrue(store.readAll(partition, "notes").isEmpty())
        assertNull(store.getOne(partition, "meta", "c"))
        assertTrue(store.getOutbox(partition, 0, null).isEmpty())
    }

    @Test
    fun `dragging a ciphertext to another key fails AAD and reads as a miss`() {
        val persistence = MemoryLocalStorePersistence()
        val store = store(persistence)
        store.commitChanges(
            partition,
            JSONArray().put(put("notes", JSONObject().put("clientId", "n1").put("body", "a"))),
        )
        val sealed = checkNotNull(persistence.getRecord(partition, "notes", "s:n1"))
        persistence.putRecord(partition, "notes", "s:n2", sealed!!.sealedValue)

        assertNull(store.getOne(partition, "notes", "n2"))
        assertNull(persistence.getRecord(partition, "notes", "s:n2"))
    }

    @Test
    fun `a refused seal writes nothing and reports false`() {
        val persistence = MemoryLocalStorePersistence()
        val store = store(persistence, FakeCipher(refuseSeal = true))
        val committed =
            store.commitChanges(
                partition,
                JSONArray().put(put("notes", JSONObject().put("clientId", "n1"))),
                intent(),
            )
        assertFalse(committed)
        assertNull(store.getOne(partition, "notes", "n1"))
        assertTrue(store.getOutbox(partition, 0, null).isEmpty())
    }

    @Test
    fun `a failure in the middle of a commit rolls the earlier changes back`() {
        val store = store()
        val committed =
            store.commitChanges(
                partition,
                JSONArray()
                    .put(put("notes", JSONObject().put("clientId", "n1")))
                    .put(put("notes", JSONObject().put("body", "no key"))),
                intent(),
            )
        assertFalse(committed)
        assertNull(store.getOne(partition, "notes", "n1"))
        assertTrue(store.getOutbox(partition, 0, null).isEmpty())
    }

    @Test
    fun `key loss reads as misses rather than plaintext or a crash`() {
        val persistence = MemoryLocalStorePersistence()
        val cipher = FakeCipher()
        val store = store(persistence, cipher)
        store.commitChanges(
            partition,
            JSONArray().put(put("notes", JSONObject().put("clientId", "n1").put("body", "a"))),
            intent(),
        )
        cipher.key = "k2"

        assertTrue(store.readAll(partition, "notes").isEmpty())
        assertNull(store.getOne(partition, "notes", "n1"))
        assertTrue(store.getOutbox(partition, 0, null).isEmpty())
    }

    @Test
    fun `clearIdentity drops only the leaving identity's partitions`() {
        val store = store()
        for (name in listOf("notes__user:u1", "habitflow__user:u1", "notes__user:u2", "notes__guest")) {
            store.registerKeyPaths(name, mapOf("notes" to "clientId"))
            store.commitChanges(name, JSONArray().put(put("notes", JSONObject().put("clientId", "n"))))
        }

        assertEquals(2, store.clearIdentity("user:u1"))
        assertTrue(store.readAll("notes__user:u1", "notes").isEmpty())
        assertTrue(store.readAll("habitflow__user:u1", "notes").isEmpty())
        assertEquals(1, store.readAll("notes__user:u2", "notes").size)
        assertEquals(1, store.readAll("notes__guest", "notes").size)
        assertNotNull(store.getOne("notes__user:u2", "notes", "n"))
    }

    @Test
    fun `clearAll drops every partition on key rotation`() {
        val store = store()
        store.commitChanges(
            partition,
            JSONArray().put(put("notes", JSONObject().put("clientId", "n1"))),
            intent(),
        )
        store.clearAll()
        assertTrue(store.readAll(partition, "notes").isEmpty())
        assertTrue(store.getOutbox(partition, 0, null).isEmpty())
    }

    @Test
    fun `rejects an invalid partition name instead of writing outside a product namespace`() {
        val store = store()
        assertFalse(store.commitChanges("../escape__guest", JSONArray(), null))
        assertTrue(store.readAll("notes__user:", "notes").isEmpty())
    }
}
