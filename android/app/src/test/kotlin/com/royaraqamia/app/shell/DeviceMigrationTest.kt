package com.royaraqamia.app.shell

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The shell's half of the origin migration (#2514, ADR-0283): when the old
 * page goes first, when the bundle restores, when the old copy may be deleted,
 * and that a fresh install never opens `/migrate`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class DeviceMigrationTest {
    private lateinit var context: Context
    private val first = "3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11"
    private val second = "44444444-5555-4666-8777-888888888888"

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences("roy_shell_migration", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun entry(id: String, identity: String = "guest", records: Int = 2, bytes: Int = 50) =
        JSONObject()
            .put("migrationId", id)
            .put("identity", identity)
            .put("records", records)
            .put("bytes", bytes)

    @Test
    fun `a fresh install with no old data never opens the migration page`() {
        assertNull(DeviceMigration.launchUrl(context, false))
        assertEquals("none", JSONObject(DeviceMigration.statusJson(context)).getString("phase"))
        assertEquals("[]", DeviceMigration.pendingJson(context))
    }

    @Test
    fun `a device with old data opens the upload page once and hands the ids to the bundle`() {
        assertEquals(
            "https://royaraqamia.com/migrate?handoff=1",
            DeviceMigration.launchUrl(context, true),
        )
        assertEquals(
            "uploading",
            JSONObject(DeviceMigration.statusJson(context)).getString("phase"),
        )
        // Before the hand-off lands, the next launch retries the old origin.
        assertEquals(
            "https://royaraqamia.com/migrate?handoff=1",
            DeviceMigration.launchUrl(context, true),
        )

        val uploaded = JSONArray().put(entry(first)).put(entry(second, "user:11111111-2222-4333-8444-555555555555"))
        DeviceMigration.handoff(context, uploaded.toString())

        assertNull(DeviceMigration.launchUrl(context, true))
        val pending = JSONArray(DeviceMigration.pendingJson(context))
        assertEquals(2, pending.length())
        val status = JSONObject(DeviceMigration.statusJson(context))
        assertEquals("awaiting-restore", status.getString("phase"))
        assertEquals(2, status.getInt("identities"))
        assertEquals(4, status.getInt("records"))
    }

    @Test
    fun `only the confirmed identity goes to cleanup and the copy is deleted only then`() {
        DeviceMigration.handoff(context, JSONArray().put(entry(first)).put(entry(second)).toString())
        val result =
            JSONObject()
                .put("confirmed", JSONArray().put(first))
                .put("error", "نسخة بانتظار تسجيل الدخول")
        DeviceMigration.restoreResult(context, result.toString())

        assertEquals("[]", DeviceMigration.pendingJson(context))
        assertEquals(
            "https://royaraqamia.com/migrate?done=$first&handoff=1",
            DeviceMigration.launchUrl(context, true),
        )
        assertEquals(
            "awaiting-cleanup",
            JSONObject(DeviceMigration.statusJson(context)).getString("phase"),
        )

        DeviceMigration.beginLaunch(context)
        val retried = JSONArray(DeviceMigration.pendingJson(context))
        assertEquals(1, retried.length())
        assertEquals(second, retried.getJSONObject(0).getString("migrationId"))
        assertEquals(
            "https://royaraqamia.com/migrate?done=$first&handoff=1",
            DeviceMigration.launchUrl(context, true),
        )

        DeviceMigration.cleaned(context, JSONArray().put(first).toString())
        assertEquals(
            "awaiting-restore",
            JSONObject(DeviceMigration.statusJson(context)).getString("phase"),
        )
        DeviceMigration.beginLaunch(context)
        assertEquals(
            second,
            JSONArray(DeviceMigration.pendingJson(context)).getJSONObject(0).getString("migrationId"),
        )
    }

    @Test
    fun `cleaning every confirmed id finishes the migration`() {
        DeviceMigration.handoff(context, JSONArray().put(entry(first)).toString())
        DeviceMigration.restoreResult(context, JSONObject().put("confirmed", JSONArray().put(first)).toString())
        DeviceMigration.cleaned(context, JSONArray().put(first).toString())

        val status = JSONObject(DeviceMigration.statusJson(context))
        assertEquals("done", status.getString("phase"))
        assertEquals(1, status.getInt("identities"))
        assertEquals(2, status.getInt("records"))
        assertTrue(status.getLong("completedAt") > 0)
        assertTrue(status.isNull("error"))
        assertFalse(DeviceMigration.statusJson(context).contains("\"error\":\"null\""))
        assertNull(DeviceMigration.launchUrl(context, true))
    }

    @Test
    fun `a restore that confirmed nothing stays pending for the next launch`() {
        DeviceMigration.handoff(context, JSONArray().put(entry(first, "user:11111111-2222-4333-8444-555555555555")).toString())
        DeviceMigration.restoreResult(context, JSONObject().put("confirmed", JSONArray()).put("error", "نسخة غير مُثبَتة").toString())

        assertEquals("[]", DeviceMigration.pendingJson(context))
        assertNull(DeviceMigration.launchUrl(context, true))
        DeviceMigration.beginLaunch(context)
        assertEquals(1, JSONArray(DeviceMigration.pendingJson(context)).length())
        assertTrue(DeviceMigration.statusJson(context).contains("نسخة غير مُثبَتة"))
    }

    @Test
    fun `a restore result carrying a JSON null error stores no error`() {
        DeviceMigration.handoff(context, JSONArray().put(entry(first)).toString())
        val result =
            JSONObject()
                .put("confirmed", JSONArray().put(first))
                .put("error", JSONObject.NULL)
        DeviceMigration.restoreResult(context, result.toString())

        val status = JSONObject(DeviceMigration.statusJson(context))
        assertEquals("awaiting-cleanup", status.getString("phase"))
        assertTrue(status.isNull("error"))
    }

    @Test
    fun `the old origin check finds an indexeddb directory and ignores others`() {
        val root = Files.createTempDirectory("old-origin").toFile()
        try {
            assertFalse(DeviceMigration.findOldOriginIndexedDb(root, 0))
            val other = File(root, "Default/IndexedDB/https_example.com_0.indexeddb.leveldb")
            assertTrue(other.mkdirs())
            assertFalse(DeviceMigration.findOldOriginIndexedDb(root, 0))
            val ours = File(root, "Default/IndexedDB/https_royaraqamia.com_0.indexeddb.leveldb")
            assertTrue(ours.mkdirs())
            assertTrue(DeviceMigration.findOldOriginIndexedDb(root, 0))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun `the legacy read cache purge starts pending, records failure and finishes done`() {
        val pending = JSONObject(DeviceMigration.readCachePurgeJson(context))
        assertEquals("pending", pending.getString("status"))
        assertEquals(0, pending.getInt("attempts"))
        assertEquals("pending", JSONObject(DeviceMigration.statusJson(context)).getJSONObject("readCachePurge").getString("status"))

        DeviceMigration.recordReadCachePurge(context, JSONObject().put("ok", false).put("error", "blocked").toString())
        val failed = JSONObject(DeviceMigration.readCachePurgeJson(context))
        assertEquals("failed", failed.getString("status"))
        assertEquals(1, failed.getInt("attempts"))
        assertEquals("blocked", failed.getString("error"))

        DeviceMigration.recordReadCachePurge(context, JSONObject().put("ok", true).toString())
        val done = JSONObject(DeviceMigration.readCachePurgeJson(context))
        assertEquals("done", done.getString("status"))
        assertEquals(2, done.getInt("attempts"))
        assertTrue(done.getLong("completedAt") > 0)
        assertEquals(JSONObject.NULL, done.get("error"))
    }
}
