package com.royaraqamia.app.store.local

import com.royaraqamia.app.api.ApiClient
import com.royaraqamia.app.contracts.ApiError
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.store.Identity
import com.royaraqamia.app.store.localStoreName
import com.royaraqamia.app.store.outbox.DrainReport
import com.royaraqamia.app.store.outbox.OutboxDrainer
import com.royaraqamia.app.store.outbox.OutboxIntentRow
import com.royaraqamia.app.store.outbox.OutboxQueue
import com.royaraqamia.app.store.outbox.OutboxRules
import com.royaraqamia.app.store.outbox.SendOutcome
import com.royaraqamia.app.store.outbox.WriteRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * The background half of a product's native encrypted Local Store (#2620,
 * Phase 1/2).
 *
 * The page drains its own Outbox while open; this lets the app's existing
 * WorkManager drain (`OutboxDrainWorker` -> `AppGraph.drainOutbox`) replay a
 * queued write from the unified encrypted store while the document is closed.
 * It reads the same sealed `<product>__<identity>` partition the web UI writes
 * through `RoyShellLocalStore` and sends through the product's existing native
 * write transport, so the server keeps one endpoint contract and the queue
 * keeps one replay order.
 */
class EncryptedProductOutbox(
    private val store: EncryptedLocalStore,
    private val product: String,
    private val identity: () -> Identity,
    private val client: ApiClient,
    private val signedIn: () -> Boolean,
    private val online: () -> Boolean = { true },
    private val requestFor: (OutboxIntentRow) -> WriteRequest?,
    private val random: () -> Double = { Math.random() },
    private val nowMillis: () -> Long = { System.currentTimeMillis() },
) {
    private val drainMutex = Mutex()

    private fun partition(): String = localStoreName(product, identity())

    private fun report(replayed: Int = 0, partition: String = partition()): DrainReport =
        if (identity() is Identity.Guest) {
            // A guest's queue waits for sign-in, when the web store claims the
            // guest partition into the account (ADR-0027); it is not owed work
            // the signed-out background worker may spend a refresh token on.
            DrainReport(replayed = 0, pending = 0, failed = 0, dead = 0)
        } else {
            DrainReport(
                replayed = replayed,
                pending = store.countOutbox(partition, OutboxIntentRow.STATUS_PENDING),
                failed = store.countOutbox(partition, OutboxIntentRow.STATUS_FAILED),
                dead = store.countOutbox(partition, OutboxIntentRow.STATUS_DEAD),
            )
        }

    /** Pending work as the pill and the worker's owed check see it. */
    suspend fun status(): DrainReport = withContext(Dispatchers.IO) { report() }

    suspend fun drain(): DrainReport =
        withContext(Dispatchers.IO) {
            drainMutex.withLock {
                if (!signedIn() || !online()) return@withLock report()
                val expected = identity()
                val partition = localStoreName(product, expected)
                val queue =
                    object : OutboxQueue {
                        override suspend fun page(after: Long, limit: Int): List<OutboxIntentRow> =
                            store.getOutbox(partition, after, limit).mapNotNull(::toRow)

                        override suspend fun count(status: String): Int =
                            store.countOutbox(partition, status)

                        override suspend fun remove(seq: Long) {
                            store.deleteOutboxEntries(partition, listOf(seq))
                        }

                        override suspend fun patch(
                            entry: OutboxIntentRow,
                            attempts: Int,
                            status: String,
                            lastError: String?,
                            nextAttemptAt: Long,
                        ) {
                            store.patchOutboxEntry(
                                partition,
                                entry.seq,
                                attempts,
                                status,
                                lastError,
                                nextAttemptAt,
                            )
                        }

                        override suspend fun discardDead(now: Long): Int =
                            store.discardDeadOutbox(
                                partition,
                                now - OutboxRules.DISCARD_AFTER_MS,
                            )
                    }
                OutboxDrainer(
                    queue = queue,
                    send = ::send,
                    signedIn = signedIn,
                    online = online,
                    now = nowMillis,
                    random = random,
                    stillOurs = { identity() == expected },
                ).drain()
            }
        }

    private suspend fun send(entry: OutboxIntentRow): SendOutcome {
        val request =
            try {
                requestFor(entry)
            } catch (_: Exception) {
                return SendOutcome.Permanent
            }
        // Null means the page has to finish this intent first (for example a
        // chat attachment whose bytes it still owns): keep it queued, not dead.
        if (request == null) return SendOutcome.Transient
        return when (val answer = client.send(request.method, request.path, request.body)) {
            is ApiResult.Success -> SendOutcome.Accepted
            is ApiResult.Failure ->
                when (val error = answer.error) {
                    is ApiError.Server -> OutboxRules.classify(error.status)
                    ApiError.NotSignedIn -> SendOutcome.Transient
                    is ApiError.Network -> SendOutcome.Transient
                    is ApiError.InvalidContract -> SendOutcome.Permanent
                }
        }
    }

    private fun toRow(entry: JSONObject): OutboxIntentRow? =
        runCatching {
            val payload = entry.opt("payload")
            OutboxIntentRow(
                seq = (entry.opt("seq") as? Number)?.toLong() ?: return null,
                id = entry.optString("id"),
                entity = entry.optString("entity"),
                type = entry.optString("type"),
                payload = if (payload == null || payload == JSONObject.NULL) "{}" else payload.toString(),
                createdAt = (entry.opt("createdAt") as? Number)?.toLong() ?: 0L,
                attempts = (entry.opt("attempts") as? Number)?.toInt() ?: 0,
                status = entry.optString("status", OutboxIntentRow.STATUS_PENDING),
                lastError = if (entry.isNull("lastError")) null else entry.optString("lastError"),
                nextAttemptAt = (entry.opt("nextAttemptAt") as? Number)?.toLong() ?: 0L,
            )
        }.getOrNull()
}
