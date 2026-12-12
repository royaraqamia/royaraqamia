package com.royaraqamia.app.store.outbox

import kotlin.math.floor
import kotlin.math.min
import kotlin.math.pow

/** What one replay attempt came to, which decides what happens to its intent. */
enum class SendOutcome {
    /** The server accepted it: the intent is removed. */
    Accepted,

    /** Retry later: the intent stays pending, backs off, and the run stops. */
    Transient,

    /** The server will never accept it: kept as `failed`, surfaced, then retired to `dead`. */
    Permanent,
}

/** Who keeps a row when a pull meets a local copy (ADR-0029). */
enum class ConflictWinner { Local, Server }

/**
 * What a committing write came to (#2446).
 *
 * The refusal is a *result*, not an exception: being at the queue's cap is a
 * state a person can leave by syncing, and a transaction that threw would have
 * to be translated back into "nothing was written" at every call site anyway.
 */
enum class WriteOutcome {
    /** The row and its intent are both on disk. */
    Applied,

    /** The queue is at [OutboxRules.MAX_PENDING]: neither was written. */
    Refused,
}

/**
 * The Outbox's rules, written once (#650).
 *
 * `shared/fixtures/offline-writes/habitflow.json` is the source of every case
 * here, and the web's `frontend/shared/local-store/outbox.ts` /
 * `conflict.ts` / `sync-transport.ts` are the other implementation. The two
 * engines sit on either side of a fixture that neither owns, so a rule changed in
 * one and not the other fails a suite instead of losing a write on a device
 * (`docs/mobile/two-clients.md`, rule 3).
 */
object OutboxRules {
    /** The first retry waits at most this long. */
    const val BACKOFF_BASE_MS = 2_000L

    /** …and no retry waits longer, however long the device stays offline. */
    const val BACKOFF_MAX_MS = 5 * 60 * 1_000L

    /**
     * How long a refused intent stays `failed`, visible and retryable, before the
     * drain retires it to `dead` (ADR-0273).
     *
     * A permanent refusal is not an event the server will undo, so waiting cannot
     * make the write sendable — but the write is the user's, and it must outlive
     * the screen that produced it by enough that a person can see it and act. A
     * month is that window, and it is the age of the *intent*: a manual retry
     * re-arms the row and restarts the clock.
     */
    const val DEAD_AFTER_MS = 30L * 24 * 60 * 60 * 1_000

    /**
     * How long a dead intent is kept, payload and all, before the drain discards
     * it. This is the only path that removes a row the server never accepted, so
     * it is deliberately the longest one: ninety days after the write, not after
     * the retirement.
     */
    const val DISCARD_AFTER_MS = 90L * 24 * 60 * 60 * 1_000

    /**
     * How many intents one drain reads at a time.
     *
     * The drain is a page per query, not a table per query: the order is still
     * `seq` ascending, so a page is exactly the next writes to replay, and a
     * queue that a year of refusals filled costs a page to read, not a year.
     */
    const val PAGE_SIZE = 50

    /**
     * How many `pending` intents a store may hold before a new write is refused
     * before it is written (#2446).
     *
     * The Outbox exists so a write is never lost, which means it also cannot
     * grow without a bound: a queue that a month offline filled is a queue
     * nobody can deliver in a reconnect. Four drain pages is the bound — a full
     * queue still drains in four round trips, and its size is set by the
     * highest-volume writer (a chat day), not the lowest.
     *
     * Only `pending` counts: a `failed` intent waits for a person, and a `dead`
     * one is already terminal (ADR-0273), so neither is work a drain still owes.
     *
     * Pinned by `shared/fixtures/offline-writes/habitflow.json`
     * (`limits.maxPending`), which both clients run.
     */
    const val MAX_PENDING = 200

    /**
     * Whether a store with this many `pending` intents has room for one more.
     * The refusal happens *before* the row is written, so a refused write leaves
     * neither the row nor its intent: the lost write the Outbox prevents.
     */
    fun admitsWrite(pending: Int): Boolean = pending < MAX_PENDING

    /**
     * Exponential backoff with full jitter (ADR-0029): the cap keeps a long-
     * offline device from hammering the server on reconnect, the jitter keeps
     * many devices from retrying in lockstep.
     *
     * `attempts` is the number *after* this failure, so the first failure uses
     * the base delay. `random` is a `[0, 1)` double, injected so the fixture can
     * pin an answer both clients must produce.
     */
    fun backoffDelay(attempts: Int, random: Double): Long {
        val exponent = maxOf(0, attempts - 1)
        val ceiling = min(BACKOFF_MAX_MS.toDouble(), BACKOFF_BASE_MS * 2.0.pow(exponent))
        return floor(random * ceiling).toLong()
    }

    /**
     * Whether an intent may be sent now. A `failed` one is never due on its own,
     * and a `dead` one never is: it is terminal until a person re-arms it.
     */
    fun isDue(status: String, nextAttemptAt: Long, now: Long): Boolean =
        status == OutboxIntentRow.STATUS_PENDING && nextAttemptAt <= now

    /**
     * Whether a refused intent has outlived the window it is surfaced in and
     * becomes `dead` (ADR-0273). Only `failed` retires: a `pending` intent is
     * still owed, however old it is, and a `dead` one already is terminal.
     */
    fun isRetirable(status: String, createdAt: Long, now: Long): Boolean =
        status == OutboxIntentRow.STATUS_FAILED && now - createdAt >= DEAD_AFTER_MS

    /**
     * Whether a dead intent has outlived retention and may be discarded. Nothing
     * else removes a row the server never accepted, so this predicate is the one
     * place that decides the write is gone.
     */
    fun isDiscardable(status: String, createdAt: Long, now: Long): Boolean =
        status == OutboxIntentRow.STATUS_DEAD && now - createdAt >= DISCARD_AFTER_MS

    /**
     * The split the web's `classifySyncError` makes, from an HTTP status.
     *
     * 401 is retryable because it means "no session right now", not "this intent
     * is malformed": the write must survive until sign-in, not be failed. 408,
     * 409, 425 and 429 are the server saying "later", and 5xx is the server
     * failing. Everything else in 4xx is the server refusing this body.
     */
    fun classify(status: Int?): SendOutcome = when {
        status == null -> SendOutcome.Transient
        status in 200..299 -> SendOutcome.Accepted
        status >= 500 -> SendOutcome.Transient
        status >= 400 && status !in RETRYABLE_STATUS -> SendOutcome.Permanent
        else -> SendOutcome.Transient
    }

    /**
     * Who wins when a pull meets the local copy.
     *
     * Last write wins on `updatedAt`, and ties go to the device: the server has
     * to be *strictly* newer to replace a row, so a pull that arrives with the
     * same timestamp cannot undo an edit made in the same millisecond. A row
     * whose write is still queued is not a conflict at all — the device's copy is
     * what the user is looking at, and the server is about to hear about it.
     */
    fun conflictWinner(
        localUpdatedAt: String?,
        serverUpdatedAt: String?,
        pending: Boolean,
    ): ConflictWinner = when {
        pending -> ConflictWinner.Local
        localUpdatedAt.isNullOrEmpty() -> ConflictWinner.Server
        serverUpdatedAt.isNullOrEmpty() -> ConflictWinner.Local
        serverUpdatedAt > localUpdatedAt -> ConflictWinner.Server
        else -> ConflictWinner.Local
    }

    private val RETRYABLE_STATUS = setOf(401, 408, 409, 425, 429)
}
