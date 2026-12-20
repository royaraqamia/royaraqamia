package com.royaraqamia.app.debug

import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.royaraqamia.app.AppGraph
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.session.SessionKeyStore
import com.royaraqamia.app.session.SignInOutcome
import com.royaraqamia.app.store.habitflow.HabitWriteTransport
import com.royaraqamia.app.store.habitflow.WritePayloads
import com.royaraqamia.app.store.localStoreName
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Outbox drill's device half (#650): a debug-only activity the
 * `npm run android:outbox-drill` script drives over adb.
 *
 * The case it exists for cannot be driven from a browser or a JVM test: a write
 * is made with no radio, the process is killed, the radio returns, and the app
 * that comes back has to deliver it. A screen cannot be told to do that, and an
 * instrumented test cannot outlive its own process. So the drill activity does
 * the three things a human would — sign in, write, and (after the kill) drain —
 * and prints one log line per step under [TAG], which the script reads back.
 *
 * It is declared in `src/debug/AndroidManifest.xml` only, so a release APK has
 * neither the activity nor a way to seed a write. Its strings are English for
 * the same reason the workbench's are: a developer reads them, not a member.
 */
class OutboxDrillActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mode = intent.getStringExtra(EXTRA_MODE).orEmpty()

        lifecycleScope.launch {
            val graph = AppGraph.create(
                context = this@OutboxDrillActivity,
                siteUrl = BuildConfig.SITE_URL,
                authUrl = BuildConfig.SUPABASE_AUTH_URL,
                anonKey = BuildConfig.SUPABASE_ANON_KEY,
            )
            when (mode) {
                MODE_SIGN_IN -> signIn(graph)
                MODE_SEED -> seed(graph)
                MODE_VERIFY -> verify(graph)
                else -> Log.i(TAG, "unknown mode: $mode")
            }
            finish()
        }
    }

    /** Online, before the radio is cut: the session every later step reads. */
    private suspend fun signIn(graph: AppGraph) {
        val email = intent.getStringExtra(EXTRA_EMAIL).orEmpty()
        val password = intent.getStringExtra(EXTRA_PASSWORD).orEmpty()
        when (val outcome = graph.signIn(email, password)) {
            is SignInOutcome.SignedIn -> Log.i(TAG, "signed-in true")
            SignInOutcome.Refused -> Log.i(TAG, "signed-in false refused")
            is SignInOutcome.Unreachable -> Log.i(TAG, "signed-in false unreachable ${outcome.detail}")
        }
    }

    /**
     * Offline: the write is committed to the database and its intent, and nothing
     * else. `start()` is deliberately not called — a refresh with no radio would
     * spend ten seconds timing out, and the point is that the write does not need
     * a session, only the identity the last sign-in remembered.
     */
    private suspend fun seed(graph: AppGraph) {
        val name = intent.getStringExtra(EXTRA_NAME) ?: "Drill habit"
        val identity = graph.session.storeIdentity
        val partition = localStoreName(HabitWriteTransport.PRODUCT, identity)
        val id = UUID.randomUUID().toString()
        val now = Instant.now().toString()
        val store = SessionKeyStore.localStore(applicationContext)
        val row =
            JSONObject()
                .put("id", id)
                .put("clientId", id)
                .put("name", name)
                .put("frequency", "daily")
                .put("createdAt", now)
                .put("updatedAt", now)
                .put("archived", false)
                .put("target", JSONObject.NULL)
                .put("targetPeriod", JSONObject.NULL)
                .put("reminderTime", JSONObject.NULL)
                .put("deletedAt", JSONObject.NULL)
        val intentRow =
            JSONObject()
                .put("id", id)
                .put("entity", "habit")
                .put("type", "habit.create")
                .put("payload", JSONObject(WritePayloads.createHabit(id, name, now)))
                .put("createdAt", System.currentTimeMillis())
                .put("attempts", 0)
                .put("status", "pending")
                .put("lastError", JSONObject.NULL)
                .put("nextAttemptAt", 0L)
        check(
            store.commitChanges(
                partition,
                JSONArray().put(JSONObject().put("store", "habits").put("put", row)),
                intentRow,
            )
        ) { "the encrypted Local Store refused the drill write" }
        val status = graph.outboxStatus()
        Log.i(TAG, "queued $id pending=${status.pending} identity=${identity.key}")
    }

    /**
     * After the kill and the radio: the launch path the app itself runs — restore
     * the session, drain the queue, then pull to prove the row is on the server.
     *
     * The row is deleted afterwards, which is both the cleanup (the drill owns
     * the account's rows, so it may not leave one behind) and a second write
     * exercising the delete path on a real device.
     */
    private suspend fun verify(graph: AppGraph) {
        val expected = intent.getStringExtra(EXTRA_ID).orEmpty()
        val signedIn = graph.start()
        val report = graph.drainOutbox()
        Log.i(
            TAG,
            "drained signed-in=$signedIn pending=${report.pending} failed=${report.failed} " +
                "replayed=${report.replayed}",
        )

        val identity = graph.session.storeIdentity
        val partition = localStoreName(HabitWriteTransport.PRODUCT, identity)
        val store = SessionKeyStore.localStore(applicationContext)
        val present = store.getOne(partition, "habits", expected) != null
        Log.i(TAG, "verified $expected present=$present")

        if (present) {
            val now = Instant.now().toString()
            val deleteRow =
                JSONObject(WritePayloads.deleteHabit(expected, now))
            check(
                store.commitChanges(
                    partition,
                    JSONArray().put(
                        JSONObject().put("store", "habits").put("delete", expected)
                    ),
                    JSONObject()
                        .put("id", UUID.randomUUID().toString())
                        .put("entity", "habit")
                        .put("type", "habit.delete")
                        .put("payload", deleteRow)
                        .put("createdAt", System.currentTimeMillis())
                        .put("attempts", 0)
                        .put("status", "pending")
                        .put("lastError", JSONObject.NULL)
                        .put("nextAttemptAt", 0L),
                )
            ) { "the encrypted Local Store refused the drill cleanup" }
            val cleaned = graph.drainOutbox()
            Log.i(TAG, "cleaned $expected pending=${cleaned.pending} failed=${cleaned.failed}")
        }
    }

    private companion object {
        /** One tag for the script: every line it waits for starts with this. */
        const val TAG = "RoyOutbox"

        const val EXTRA_MODE = "roy.outbox.mode"
        const val EXTRA_EMAIL = "roy.outbox.email"
        const val EXTRA_PASSWORD = "roy.outbox.password"
        const val EXTRA_NAME = "roy.outbox.name"
        const val EXTRA_ID = "roy.outbox.id"

        const val MODE_SIGN_IN = "signin"
        const val MODE_SEED = "seed"
        const val MODE_VERIFY = "verify"
    }
}
