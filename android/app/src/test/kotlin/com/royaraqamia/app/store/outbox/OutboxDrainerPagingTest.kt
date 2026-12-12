package com.royaraqamia.app.store.outbox

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The drain's cost, measured rather than reviewed (#1653).
 *
 * The queue used to be read whole, twice, on every run — ninety-six times a day
 * on a phone — so a refused write that could never be attempted again still cost
 * a row read per drain for the life of the install. These tests pin the shape
 * that replaced it: one page per query, counts from `COUNT(*)`, a terminal `dead`
 * state, and retention that is the only thing that removes a row the server never
 * accepted.
 */
class OutboxDrainerPagingTest {

    @Test
    fun `one read is at most a page, however long the queue is`() = runBlocking {
        val queue = CountingQueue(failedRows(1_000) + dueRow(seq = 1_001, createdAt = NOW))

        val report = drain(queue)

        assertEquals("the due write behind the refusals is still delivered", 1, report.replayed)
        assertTrue("no read asked for the whole table", queue.pageSizes.all { it <= OutboxRules.PAGE_SIZE })
        assertEquals("the read is a page per query", 21, queue.pageSizes.size)
        assertEquals("only the accepted write left the queue", listOf(1_001L), queue.removed)
    }

    @Test
    fun `the report comes from counts, not from the rows a page returned`() = runBlocking {
        val queue = CountOnlyQueue(pending = 4, failed = 7, dead = 2)

        val report = drain(queue)

        assertEquals(DrainReport(replayed = 0, pending = 4, failed = 7, dead = 2), report)
        assertEquals("the drain still asked for a page", 1, queue.pages)
    }

    @Test
    fun `no drain path deletes a refused row`() = runBlocking {
        val queue = CountingQueue(failedRows(1_000, createdAt = NOW))

        drain(queue)

        assertEquals("nothing was sent, so nothing was removed", emptyList<Long>(), queue.removed)
        assertEquals("every refused row is still on disk", 1_000, queue.rows.size)
        assertEquals("and none of them retired before its window", 0, queue.countDead())
    }

    @Test
    fun `a refused row retires once, and the next pass discards it`() = runBlocking {
        val queuedAt = NOW - OutboxRules.DEAD_AFTER_MS
        val queue = CountingQueue(failedRows(1, createdAt = queuedAt))

        drain(queue, now = NOW)
        assertEquals(OutboxIntentRow.STATUS_DEAD, queue.rows.single().status)
        assertEquals("retirement removes nothing", 1, queue.rows.size)

        // The pass after retirement is the one that may discard, and only once
        // the row's own retention window has passed.
        drain(queue, now = queuedAt + OutboxRules.DISCARD_AFTER_MS)
        assertEquals("retention discarded the dead row", 0, queue.rows.size)
    }

    @Test
    fun `a dead row inside retention is kept, not read`() = runBlocking {
        val queuedAt = NOW - OutboxRules.DISCARD_AFTER_MS + 1
        val queue = CountingQueue(listOf(deadRow(seq = 1, createdAt = queuedAt)))

        drain(queue)

        assertEquals("a dead row must survive until retention", 1, queue.rows.size)
    }

    private suspend fun drain(queue: OutboxQueue, now: Long = NOW): DrainReport =
        OutboxDrainer(
            queue = queue,
            send = { SendOutcome.Accepted },
            signedIn = { true },
            online = { true },
            now = { now },
            random = { 0.5 },
        ).drain()

    private fun row(seq: Long, status: String, createdAt: Long) =
        OutboxIntentRow(
            seq = seq,
            id = "intent-$seq",
            entity = "habit",
            type = "habit.create",
            payload = "{}",
            createdAt = createdAt,
            attempts = 0,
            status = status,
            lastError = null,
            nextAttemptAt = 0,
        )

    private fun failedRows(count: Int, createdAt: Long = NOW) =
        (1..count).map { row(it.toLong(), OutboxIntentRow.STATUS_FAILED, createdAt) }

    private fun dueRow(seq: Long, createdAt: Long) =
        row(seq, OutboxIntentRow.STATUS_PENDING, createdAt)

    private fun deadRow(seq: Long, createdAt: Long) =
        row(seq, OutboxIntentRow.STATUS_DEAD, createdAt)

    private class CountingQueue(initial: List<OutboxIntentRow>) : OutboxQueue {
        var rows: List<OutboxIntentRow> = initial.sortedBy { it.seq }
        val pageSizes = mutableListOf<Int>()
        val removed = mutableListOf<Long>()

        override suspend fun page(after: Long, limit: Int): List<OutboxIntentRow> {
            pageSizes += limit
            return rows.filter { it.seq > after }.sortedBy { it.seq }.take(limit)
        }

        override suspend fun count(status: String): Int = rows.count { it.status == status }

        fun countDead(): Int = rows.count { it.status == OutboxIntentRow.STATUS_DEAD }

        override suspend fun remove(seq: Long) {
            removed += seq
            rows = rows.filterNot { it.seq == seq }
        }

        override suspend fun patch(
            entry: OutboxIntentRow,
            attempts: Int,
            status: String,
            lastError: String?,
            nextAttemptAt: Long,
        ) {
            rows =
                rows.map {
                    if (it.seq == entry.seq) {
                        it.copy(
                            attempts = attempts,
                            status = status,
                            lastError = lastError,
                            nextAttemptAt = nextAttemptAt,
                        )
                    } else {
                        it
                    }
                }
        }

        override suspend fun discardDead(now: Long): Int {
            val gone = rows.filter { it.status == OutboxIntentRow.STATUS_DEAD && now - it.createdAt >= OutboxRules.DISCARD_AFTER_MS }
            rows = rows.filterNot { it in gone }
            return gone.size
        }
    }

    /** An empty page and a report that still knows what the queue holds. */
    private class CountOnlyQueue(pending: Int, failed: Int, dead: Int) : OutboxQueue {
        private val counts =
            mapOf(
                OutboxIntentRow.STATUS_PENDING to pending,
                OutboxIntentRow.STATUS_FAILED to failed,
                OutboxIntentRow.STATUS_DEAD to dead,
            )
        var pages = 0

        override suspend fun page(after: Long, limit: Int): List<OutboxIntentRow> {
            pages += 1
            return emptyList()
        }

        override suspend fun count(status: String): Int = counts[status] ?: 0

        override suspend fun remove(seq: Long) = Unit

        override suspend fun patch(
            entry: OutboxIntentRow,
            attempts: Int,
            status: String,
            lastError: String?,
            nextAttemptAt: Long,
        ) = Unit

        override suspend fun discardDead(now: Long): Int = 0
    }

    private companion object {
        /** An instant far from any fixture's clock, with room for both windows. */
        const val NOW = 1_800_000_000_000L
    }
}
