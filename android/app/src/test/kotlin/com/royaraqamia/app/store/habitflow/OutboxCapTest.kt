package com.royaraqamia.app.store.habitflow

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.royaraqamia.app.store.outbox.OutboxIntentRow
import com.royaraqamia.app.store.outbox.OutboxRules
import com.royaraqamia.app.store.outbox.WriteOutcome
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Outbox's cap, at the transaction that enforces it (#2446).
 *
 * JVM tests against real SQLite (Robolectric), because the claim is about both
 * tables: a write refused past [OutboxRules.MAX_PENDING] must leave neither the
 * row nor its intent, and only a real transaction can be asked that. A fake
 * store would prove the fake refuses.
 */
@RunWith(RobolectricTestRunner::class)
class OutboxCapTest {
    private lateinit var context: Context
    private lateinit var database: HabitDatabase
    private lateinit var dao: HabitDao

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        database =
            Room.inMemoryDatabaseBuilder(context, HabitDatabase::class.java)
                .allowMainThreadQueries()
                .build()
        dao = database.habits()
    }

    @After
    fun tearDown() {
        database.close()
    }

    @Test
    fun `a write at the cap is refused and leaves neither the row nor its intent`() = runBlocking {
        seedPending(OutboxRules.MAX_PENDING)
        val habit = habit("h-refused")
        val intent = intent("i-refused")

        assertEquals(WriteOutcome.Refused, dao.commitHabit(habit, intent))

        assertNull("the row must not exist", dao.habit("h-refused"))
        assertEquals(
            "the queue must not grow",
            OutboxRules.MAX_PENDING,
            dao.countIntents(OutboxIntentRow.STATUS_PENDING),
        )
        assertTrue(
            "the intent must not exist",
            dao.outbox().none { it.id == "i-refused" },
        )
    }

    @Test
    fun `a log at the cap is refused too`() = runBlocking {
        seedPending(OutboxRules.MAX_PENDING)
        val log = log("l-refused")

        assertEquals(WriteOutcome.Refused, dao.commitLog(log, intent("i-log-refused")))

        assertNull(dao.log("h-1", log.date))
        assertTrue(dao.outbox().none { it.id == "i-log-refused" })
    }

    @Test
    fun `one seat left admits the write, and it fills the queue`() = runBlocking {
        seedPending(OutboxRules.MAX_PENDING - 1)

        assertEquals(WriteOutcome.Applied, dao.commitHabit(habit("h-last"), intent("i-last")))
        assertEquals("h-last", dao.habit("h-last")?.id)
        assertEquals(OutboxRules.MAX_PENDING, dao.countIntents(OutboxIntentRow.STATUS_PENDING))

        // The next one has no seat.
        assertEquals(WriteOutcome.Refused, dao.commitHabit(habit("h-next"), intent("i-next")))
        assertNull(dao.habit("h-next"))
    }

    @Test
    fun `a refused intent does not count toward the cap`() = runBlocking {
        seedPending(OutboxRules.MAX_PENDING - 1)
        dao.insertIntent(
            OutboxIntentRow.pending(
                id = "i-failed",
                entity = "habit",
                type = "habit.create",
                payload = "{}",
                createdAt = 0,
            ).copy(status = OutboxIntentRow.STATUS_FAILED)
        )

        // 199 pending + 1 failed: the failed one waits for a person, not a drain.
        assertEquals(WriteOutcome.Applied, dao.commitHabit(habit("h-ok"), intent("i-ok")))
        assertEquals("h-ok", dao.habit("h-ok")?.id)
    }

    private suspend fun seedPending(count: Int) {
        repeat(count) { index ->
            dao.insertIntent(
                OutboxIntentRow.pending(
                    id = "seed-$index",
                    entity = "habit",
                    type = "habit.create",
                    payload = "{}",
                    createdAt = 0,
                )
            )
        }
    }

    private fun habit(id: String) =
        HabitRow(
            id = id,
            name = "Read Quran",
            frequency = "daily",
            createdAt = "2026-12-12T00:00:00.000Z",
            archived = false,
            target = null,
            targetPeriod = null,
            reminderTime = null,
            clientId = id,
            updatedAt = "2026-12-12T00:00:00.000Z",
            deletedAt = null,
        )

    private fun log(id: String) =
        HabitLogRow(
            id = id,
            habitId = "h-1",
            date = "2026-12-12",
            completed = true,
            completedAt = "2026-12-12T00:00:00.000Z",
            kind = "complete",
            note = null,
            clientId = id,
            updatedAt = "2026-12-12T00:00:00.000Z",
            deletedAt = null,
        )

    private fun intent(id: String) =
        OutboxIntentRow.pending(
            id = id,
            entity = "habit",
            type = "habit.create",
            payload = "{}",
            createdAt = 0,
        )
}
