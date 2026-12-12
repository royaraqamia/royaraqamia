package com.royaraqamia.app.store.outbox

/** What one drain came to, which is what the pill and the drill report. */
data class DrainReport(
    /** Intents the server accepted during this run. */
    val replayed: Int,
    /** Intents still queued: backed off, or never attempted. */
    val pending: Int,
    /** Intents the server refused permanently and a person can still retry. */
    val failed: Int,
    /** Refused intents past their window: terminal, counted, discarded later. */
    val dead: Int = 0,
)

/** The slice of the store the drainer reads and writes; kept narrow so it is easy to fake. */
interface OutboxQueue {
    /**
     * One page of intents in replay order, after [after]: `seq > after`, at most
     * [limit] rows. The keyset is what keeps the read proportional to the work
     * there is rather than to the queue's lifetime (#1653).
     */
    suspend fun page(after: Long, limit: Int): List<OutboxIntentRow>

    /** How many intents currently hold [status]; the report's only source. */
    suspend fun count(status: String): Int

    suspend fun remove(seq: Long)

    suspend fun patch(
        entry: OutboxIntentRow,
        attempts: Int,
        status: String,
        lastError: String?,
        nextAttemptAt: Long,
    )

    /** Discards the dead intents past their window; returns how many went. */
    suspend fun discardDead(now: Long): Int
}

/**
 * Replays the Outbox to the server (#650), with the web's rules rather than a
 * second opinion about them (`shared/fixtures/offline-writes/habitflow.json`):
 *
 * - strict order — a pending intent that is not due stops the run, so a later
 *   write never overtakes an earlier one;
 * - a permanent refusal is kept as `failed` and surfaced, never dropped, and the
 *   run continues past it;
 * - a transient failure backs the intent off and stops the run;
 * - an accepted intent is removed, and nothing else removes one — except
 *   retention, below;
 * - a page at a time — the queue is read `seq > after LIMIT page`, so a drain
 *   costs what it has to send, not the lifetime of the table (#1653);
 * - a refused intent past [OutboxRules.DEAD_AFTER_MS] becomes `dead` and a dead
 *   one past [OutboxRules.DISCARD_AFTER_MS] is discarded (ADR-0273). Dead is the
 *   terminal state that used to not exist: the row is still there, the pill still
 *   counts it, and a person can still re-arm it, but no drain will ever attempt
 *   it again.
 *
 * The engine is product-agnostic — the queue and the sender are injected — so
 * the JVM suite can run it against the fixture's cases without a database, and
 * the repository can bind it to real Room access without the engine knowing.
 * It lives in `store/outbox` rather than in HabitFlow's package for that reason:
 * SpendTrack's queue (#653) drains with these rules, not with a second copy.
 *
 * It also stops when the store's identity changes mid-run: an intent belongs to
 * the identity that queued it, and a sign-out during a flush must not have the
 * next `seq` it reads removed from another account's queue.
 */
class OutboxDrainer(
    private val queue: OutboxQueue,
    private val send: suspend (OutboxIntentRow) -> SendOutcome,
    private val signedIn: () -> Boolean = { true },
    private val online: () -> Boolean = { true },
    private val now: () -> Long = { System.currentTimeMillis() },
    private val random: () -> Double = { Math.random() },
    private val stillOurs: () -> Boolean = { true },
) {
    suspend fun drain(): DrainReport {
        var replayed = 0

        if (!signedIn() || !online()) return report(replayed)

        // Retention first: the window a dead row was kept for has passed or it
        // has not, and that answer is cheaper to act on than to read around.
        queue.discardDead(now())

        var after = 0L
        draining@ while (true) {
            val page = queue.page(after, OutboxRules.PAGE_SIZE)
            if (page.isEmpty()) break

            for (entry in page) {
                // Advance the keyset past this row before anything can leave the
                // loop, so a page of rows the send will not touch still ends.
                after = entry.seq

                // A changed identity is "stop", not "continue": the rows this run
                // would touch now belong to someone else.
                if (!stillOurs()) break@draining
                if (entry.status == OutboxIntentRow.STATUS_DEAD) continue
                if (entry.status == OutboxIntentRow.STATUS_FAILED) {
                    if (OutboxRules.isRetirable(entry.status, entry.createdAt, now())) {
                        queue.patch(
                            entry = entry,
                            attempts = entry.attempts,
                            status = OutboxIntentRow.STATUS_DEAD,
                            lastError = entry.lastError,
                            nextAttemptAt = entry.nextAttemptAt,
                        )
                    }
                    continue
                }
                if (!OutboxRules.isDue(entry.status, entry.nextAttemptAt, now())) {
                    break@draining
                }
                if (!online()) break@draining

                when (send(entry)) {
                    SendOutcome.Accepted -> {
                        queue.remove(entry.seq)
                        replayed += 1
                    }
                    SendOutcome.Permanent ->
                        queue.patch(
                            entry = entry,
                            attempts = entry.attempts,
                            status = OutboxIntentRow.STATUS_FAILED,
                            lastError = "refused",
                            nextAttemptAt = entry.nextAttemptAt,
                        )
                    SendOutcome.Transient -> {
                        val attempts = entry.attempts + 1
                        queue.patch(
                            entry = entry,
                            attempts = attempts,
                            status = OutboxIntentRow.STATUS_PENDING,
                            lastError = "unreachable",
                            nextAttemptAt = now() + OutboxRules.backoffDelay(attempts, random()),
                        )
                        break@draining
                    }
                }
            }

            // A short page is the end of the queue; a full one may have more.
            if (page.size < OutboxRules.PAGE_SIZE) break
        }

        return report(replayed)
    }

    /**
     * Counts, not rows: the three counts come from `COUNT(*) … WHERE status`, so
     * the report costs three numbers however long the table has been alive.
     */
    private suspend fun report(replayed: Int): DrainReport =
        DrainReport(
            replayed = replayed,
            pending = queue.count(OutboxIntentRow.STATUS_PENDING),
            failed = queue.count(OutboxIntentRow.STATUS_FAILED),
            dead = queue.count(OutboxIntentRow.STATUS_DEAD),
        )
}
