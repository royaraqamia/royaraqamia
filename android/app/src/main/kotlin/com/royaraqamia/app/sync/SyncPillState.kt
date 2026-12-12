package com.royaraqamia.app.sync

/**
 * The sync pill's states (#649, #650), the app's half of
 * `frontend/ui/shared/sync-status-pill.tsx`.
 *
 * All five of the site's are here. Three describe a read (#649); "pending" and
 * "failed" describe the Outbox the app holds since #650, and a state the app
 * cannot enter is still not declared — the pill shows what its queue and its
 * pull actually are.
 */
sealed interface SyncPillState {
    /** The radio is off. Rows still paint; nothing can reach the server. */
    data class Offline(val pending: Int = 0) : SyncPillState

    /** The pull was attempted and the server never answered. */
    data object RefreshFailed : SyncPillState

    /** A pull is in flight. */
    data object Syncing : SyncPillState

    /** Writes are durable and waiting for the server (#650). */
    data class Pending(val count: Int) : SyncPillState

    /** The server refused a queued write permanently; the pill offers a retry. */
    data class Failed(val count: Int) : SyncPillState

    /**
     * A refused write past its window (#1653, ADR-0273): still on the device and
     * still retryable by a person, but no drain will attempt it again, and
     * retention will discard it. It is its own state because the sentence has to
     * say *why* the write is about to go, not just that it did not arrive.
     */
    data class Expired(val count: Int) : SyncPillState
}
