package com.royaraqamia.app.shell

import com.royaraqamia.app.session.ReadCacheCipher
import com.royaraqamia.app.store.local.EncryptedLocalStore
import com.royaraqamia.app.store.local.MemoryLocalStorePersistence
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The origin-restricted bridge over the native encrypted Local Store (#2620,
 * Phase 1). The WebView is absent on the JVM, so the pure [handle] contract,
 * validation and result shapes are held directly.
 */
class ShellLocalStoreBridgeTest {
    private class ReversibleCipher : ReadCacheCipher {
        private fun bound(aad: ByteArray): String = Base64.getEncoder().encodeToString(aad)

        override fun seal(plainText: String, associatedData: ByteArray): String =
            "k|${bound(associatedData)}|${Base64.getEncoder().encodeToString(plainText.toByteArray())}"

        override fun open(sealed: String, associatedData: ByteArray): String {
            val parts = sealed.split('|')
            require(parts[0] == "k" && parts[1] == bound(associatedData))
            return String(Base64.getDecoder().decode(parts[2]))
        }
    }

    private fun bridge(
        store: EncryptedLocalStore = EncryptedLocalStore(MemoryLocalStorePersistence(), ReversibleCipher()),
        allowed: Boolean = true,
    ): ShellLocalStoreBridge =
        ShellLocalStoreBridge(store, { _ -> }, { allowed })

    private fun result(raw: String): JSONObject = JSONObject(raw)

    @Test
    fun `a call from outside the bundled origin is refused`() {
        val refused = result(bridge(allowed = false).handle("readAll", """{"name":"notes__guest","store":"notes"}"""))
        assertFalse(refused.getBoolean("ok"))
        assertEquals("forbidden", refused.getString("reason"))
    }

    @Test
    fun `opens a partition and round-trips records and intents`() {
        val bridge = bridge()
        assertTrue(
            result(
                bridge.handle(
                    "open",
                    """{"name":"notes__guest","stores":{"notes":"clientId"}}""",
                )
            ).getBoolean("ok")
        )
        val row = JSONObject().put("clientId", "n1").put("id", "n1").put("body", "text")
        val intent =
            JSONObject()
                .put("id", "i1")
                .put("entity", "note")
                .put("type", "note.create")
                .put("payload", JSONObject().put("clientId", "n1"))
                .put("createdAt", 1L)
                .put("attempts", 0)
                .put("status", "pending")
                .put("lastError", JSONObject.NULL)
                .put("nextAttemptAt", 0L)
        val committed =
            result(
                bridge.handle(
                    "commitChanges",
                    JSONObject()
                        .put("name", "notes__guest")
                        .put("changes", JSONArray().put(JSONObject().put("store", "notes").put("put", row)))
                        .put("intent", intent)
                        .toString(),
                )
            )
        assertTrue(committed.getBoolean("committed"))

        val read = result(bridge.handle("readAll", """{"name":"notes__guest","store":"notes"}"""))
        assertEquals("text", read.getJSONArray("rows").getJSONObject(0).getString("body"))
        val one = result(bridge.handle("getOne", """{"name":"notes__guest","store":"notes","key":"n1"}"""))
        assertEquals("text", one.getJSONObject("row").getString("body"))

        val outbox = result(bridge.handle("getOutbox", """{"name":"notes__guest"}"""))
        assertEquals(1, outbox.getJSONArray("entries").length())
        assertEquals(1L, outbox.getJSONArray("entries").getJSONObject(0).getLong("seq"))

        val patched =
            result(
                bridge.handle(
                    "putOutboxEntries",
                    JSONObject()
                        .put("name", "notes__guest")
                        .put(
                            "entries",
                            JSONArray().put(
                                JSONObject(outbox.getJSONArray("entries").getJSONObject(0).toString())
                                    .put("status", "failed")
                                    .put("attempts", 2)
                            ),
                        )
                        .toString(),
                )
            )
        assertTrue(patched.getBoolean("stored"))
        assertEquals(
            2,
            result(bridge.handle("getOutboxEntry", """{"name":"notes__guest","seq":1}"""))
                .getJSONObject("entry")
                .getInt("attempts"),
        )

        assertTrue(result(bridge.handle("delete", """{"name":"notes__guest","store":"notes","keys":["n1"]}""")).getBoolean("deleted"))
        assertEquals(0, result(bridge.handle("readAll", """{"name":"notes__guest","store":"notes"}""")).getJSONArray("rows").length())
    }

    @Test
    fun `replaces a queued singleton intent through commitChanges`() {
        val bridge = bridge()
        assertTrue(
            result(
                bridge.handle(
                    "open",
                    """{"name":"quran__guest","stores":{"readingPosition":"key"}}""",
                )
            ).getBoolean("ok")
        )
        fun intent(id: String, ayah: Int): JSONObject =
            JSONObject()
                .put("id", id)
                .put("entity", "position")
                .put("type", "position.set")
                .put("payload", JSONObject().put("ayah", ayah))
                .put("createdAt", 1L)
                .put("attempts", 0)
                .put("status", "pending")
                .put("lastError", JSONObject.NULL)
                .put("nextAttemptAt", 0L)
        fun commit(ayah: Int, id: String, replace: Boolean): JSONObject =
            result(
                bridge.handle(
                    "commitChanges",
                    JSONObject()
                        .put("name", "quran__guest")
                        .put(
                            "changes",
                            JSONArray().put(
                                JSONObject()
                                    .put("store", "readingPosition")
                                    .put(
                                        "put",
                                        JSONObject().put("key", "current").put("ayah", ayah),
                                    )
                            ),
                        )
                        .put("intent", intent(id, ayah))
                        .apply {
                            if (replace) {
                                put("replaceOutboxTypes", JSONArray().put("position.set"))
                            }
                        }
                        .toString(),
                )
            )
        assertTrue(commit(1, "p1", false).getBoolean("committed"))
        assertTrue(commit(2, "p2", true).getBoolean("committed"))
        val outbox = result(bridge.handle("getOutbox", """{"name":"quran__guest"}"""))
        assertEquals(1, outbox.getJSONArray("entries").length())
        assertEquals("p2", outbox.getJSONArray("entries").getJSONObject(0).getString("id"))
        assertEquals(
            2,
            result(
                bridge.handle(
                    "getOne",
                    """{"name":"quran__guest","store":"readingPosition","key":"current"}""",
                )
            )
                .getJSONObject("row")
                .getInt("ayah"),
        )
    }

    @Test
    fun `validates names, stores, keys and methods`() {
        val bridge = bridge()
        for (payload in listOf(
            """{"name":"bad__name","store":"notes"}""",
            """{"name":"notes__user:","store":"notes"}""",
            """{"name":"notes__guest","store":""}""",
            """{"name":"notes__guest","store":"notes"}""",
        ).withIndex()) {
            if (payload.index == 3) continue
            val refused = result(bridge.handle("readAll", payload.value))
            assertFalse(refused.getBoolean("ok"))
            assertEquals("invalid", refused.getString("reason"))
        }
        assertEquals("invalid", result(bridge.handle("getOne", """{"name":"notes__guest","store":"notes"}""")).getString("reason"))
        val missing = result(bridge.handle("getOne", """{"name":"notes__guest","store":"notes","key":"n1"}"""))
        assertTrue(missing.getBoolean("ok"))
        assertTrue(missing.isNull("row"))
        assertEquals("invalid", result(bridge.handle("commitChanges", """{"name":"notes__guest"}""")).getString("reason"))
        assertEquals("invalid", result(bridge.handle("readAll", "{not json")).getString("reason"))
        assertEquals("unknown_method", result(bridge.handle("inspect", "{}")).getString("reason"))
    }

    @Test
    fun `clears an identity partition`() {
        val store = EncryptedLocalStore(MemoryLocalStorePersistence(), ReversibleCipher())
        val bridge = bridge(store)
        store.registerKeyPaths("notes__user:u1", mapOf("notes" to "clientId"))
        store.commitChanges(
            "notes__user:u1",
            JSONArray().put(
                JSONObject()
                    .put("store", "notes")
                    .put("put", JSONObject().put("clientId", "n1"))
            ),
            null,
        )
        val cleared = result(bridge.handle("clearIdentity", """{"identity":"user:u1"}"""))
        assertTrue(cleared.getBoolean("ok"))
        assertEquals(1, cleared.getInt("cleared"))
        assertTrue(store.readAll("notes__user:u1", "notes").isEmpty())
        assertEquals("invalid", result(bridge.handle("clearIdentity", """{"identity":"nobody"}""")).getString("reason"))
    }
}
