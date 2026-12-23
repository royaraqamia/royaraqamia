package com.royaraqamia.app.session

import com.royaraqamia.app.store.Identity
import com.royaraqamia.app.store.IdentityStorage
import com.royaraqamia.app.store.local.EncryptedLocalStore
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/**
 * A pair as the auth server minted it, and the account it belongs to.
 *
 * `userId` travels with the pair because a sign-in and a refresh are the two
 * moments the app learns whose rows are on this device (#768), and the identity
 * a store opens under comes from the answer that just arrived rather than from a
 * claim the client would have to parse.
 *
 * [raw] is the same answer as JSON. It is memory only, and it exists for one
 * caller: the document's cookie jar, which has to receive the whole session the
 * server minted when the app rotates it (#1194).
 */
data class TokenPair(
    val accessToken: String,
    val refreshToken: String,
    val userId: String,
    /** Unix seconds the access token expires; 0 when the answer did not say. */
    val expiresAt: Long = 0,
    val raw: String? = null,
)

/**
 * The app's one process-scoped session coordinator (#501, #1194).
 *
 * Every caller — the shell launcher, the WebView auth bridge, the context's
 * outbox, the background worker and the native HTTP client — resolves the same
 * instance. That is the invariant the first-open bug broke: two callers asked
 * separately, one adopted the session and the next one spent a refresh attempt
 * against the foreground gate and returned `Unreachable` while a valid snapshot
 * existed.
 *
 * Four rules hold the coordinator together:
 *
 * 1. **One coordinator per process, one lock for the whole operation.** [restore],
 *    [start] and [renew] hold [mutex] across adoption, expiry check and network
 *    renewal. A concurrent caller waits and then sees the fresh snapshot instead
 *    of starting a second refresh against a single-use token.
 * 2. **The access token is memory only.** A restart loses it; [restore] reads
 *    the document's jar or the sealed refresh token and renews once.
 * 3. **Expiry is checked before an adoption counts as success.** A cookie that
 *    is already expired is adopted so its identity and refresh token are known,
 *    then renewed under the same lock. `start()` returning true means the token
 *    is usable, not merely present.
 * 4. **The page owns the chain only on the live origin.** On the bundled
 *    document `https://localhost` there is no page-side cookie client; native is
 *    the only refresher, so [livePageOwnsRefresh] is false there. On a live
 *    origin crossing the page owns rotation while visible and native waits.
 *
 * A refused refresh signs out; an unanswered one keeps the snapshot and the
 * sealed token. Diagnostics record each attempt without tokens or identity.
 */
class Session(
    private val store: TokenStore,
    private val refresher: TokenRefresher,
    private val identities: IdentityStorage,
    private val document: DocumentCookies? = null,
    /** Whether a live-origin page in front owns the refresh chain (#1194). */
    private val livePageOwnsRefresh: () -> Boolean = { false },
    private val readCache: SensitiveReadCache? = null,
    private val pendingStore: TokenStore? = null,
    private val localStore: EncryptedLocalStore? = null,
    private val online: () -> Boolean = { true },
    private val nowSeconds: () -> Long = { System.currentTimeMillis() / 1000 },
    private val diagnostics: SessionDiagnostics? = null,
) {
    /** What a request sends, and the generation it was sent under. */
    data class Attempt(val accessToken: String, val generation: Int)

    /**
     * The signed-in session as the app shell's WebView bridge needs it (#2509).
     * It carries no refresh token: that stays sealed in the store and never
     * crosses into page memory.
     */
    data class Snapshot(
        val accessToken: String,
        val userId: String,
        val expiresAt: Long,
        val generation: Int,
        val userJson: String?,
    )

    /** Who minted the session the app holds, which decides what a missing cookie means. */
    private enum class Source {
        None,
        /** A sign-in or refresh the app performed itself (#501). */
        Device,
        /** The session the document's jar held (#1194). */
        Document,
    }

    private val mutex = Mutex()
    private val stateListeners = CopyOnWriteArrayList<(Snapshot?) -> Unit>()

    @Volatile
    private var accessToken: String? = null

    @Volatile
    private var accessExpiresAt: Long = 0

    @Volatile
    private var generation: Int = 0

    @Volatile
    private var identity: Identity? = null

    @Volatile
    private var source: Source = Source.None

    /** The GoTrue user object of the current pair, as JSON, for the page's `user` shape. */
    @Volatile
    private var userJson: String? = null

    /**
     * Read once, at construction, so the paint path costs no disk access: a cold
     * launch's first frame asks [storeIdentity], not a preferences file.
     */
    @Volatile
    private var remembered: Identity? = identities.read()

    /** Whether a request can be sent right now, without waiting on a refresh. */
    val signedIn: Boolean
        get() = accessToken != null

    /**
     * Whose rows this device holds: the account the current pair belongs to, or
     * the one last resolved before this process started.
     *
     * A guest is the honest answer when neither is known — the same namespace a
     * first launch writes into (ADR-0027). No lookup, no lock and no network, so
     * a first frame can call it.
     */
    val storeIdentity: Identity
        get() = identity ?: remembered ?: Identity.Guest

    /** The token to send, tagged with the generation a 401 will be judged against. */
    fun attempt(): Attempt? = accessToken?.let { Attempt(it, generation) }

    /** The current session for a bridge that must not see the refresh token. */
    fun snapshot(): Snapshot? = snapshotLocked()

    /** Whether the snapshot's access token is still usable without a refresh. */
    fun isFresh(snapshot: Snapshot): Boolean =
        snapshot.expiresAt <= 0L || snapshot.expiresAt - nowSeconds() > REFRESH_SKEW_SECONDS

    /** Registers a listener for fresh session changes and sign-outs. */
    fun addStateListener(listener: (Snapshot?) -> Unit) {
        stateListeners.addIfAbsent(listener)
    }

    fun removeStateListener(listener: (Snapshot?) -> Unit) {
        stateListeners.remove(listener)
    }

    /** The bounded, non-secret session trail for the diagnostics screen. */
    fun diagnosticsJson(): String = diagnostics?.toJson() ?: "[]"

    /** Adopts the pair a sign-in minted, and makes it survive a restart. */
    suspend fun signIn(pair: TokenPair, caller: String = "signIn") {
        mutex.withLock {
            val started = System.nanoTime()
            adopt(pair, Source.Device)
            record("signIn", caller, "signed-in", "device", false, started)
        }
    }

    /**
     * Restores a usable session for the shell, the bridge or a worker.
     *
     * Serialized with every other restore and refresh: a second caller waits and
     * then sees the fresh snapshot rather than re-entering the refresh path.
     */
    suspend fun restore(caller: String = "restore"): Boolean =
        mutex.withLock { ensureFreshLocked(caller, "restore") }

    /** The non-auth launch path used by the worker and the debug drill. */
    suspend fun start(caller: String = "start"): Boolean =
        mutex.withLock { ensureFreshLocked(caller, "start") }

    /**
     * Reads the document's jar and adopts what is newer than what the app holds.
     *
     * Returns whether the app is signed in afterwards. A jar with no session and
     * a document-sourced session in memory is the page having signed out: the
     * app signs out with it rather than keeping a member the site no longer has.
     */
    suspend fun syncFromDocument(): Boolean = mutex.withLock { syncDocumentLocked() }

    /**
     * Renews the access token unless someone else already did, for the one 401
     * a request is allowed. [seenGeneration] is what [attempt] handed the caller
     * before it sent its request.
     */
    suspend fun renew(seenGeneration: Int, caller: String = "api"): Boolean =
        mutex.withLock { renewLocked(seenGeneration, caller) }

    /**
     * Drops the session. The rows the account owns stay on the device, unlinked
     * from an identity rather than deleted (ADR-0027); this call is about the
     * token, not the data. The pointer to the namespace goes with it, so a guest
     * session cannot paint the previous account's rows (#768).
     *
     * The document's jar is cleared in the same breath (#1194): a sign-out the
     * app performed has to be the site's sign-out too, or the next
     * [syncFromDocument] would sign the member straight back in.
     */
    suspend fun signOut(caller: String = "signOut") {
        mutex.withLock {
            val started = System.nanoTime()
            signOutLocked()
            record("signOut", caller, "signed-out", "store", false, started)
        }
    }

    private suspend fun ensureFreshLocked(caller: String, operation: String): Boolean {
        val started = System.nanoTime()
        val adopted = syncDocumentLocked()
        val current = snapshotLocked()
        val source = if (adopted) "cookie" else "memory"

        if (current != null && isFresh(current)) {
            record(operation, caller, if (adopted) "adopted" else "fresh", source, false, started)
            return true
        }
        if (livePageOwnsRefresh()) {
            record(
                operation,
                caller,
                if (current == null) "signed-out" else "blocked",
                source,
                false,
                started,
                detail = "live-page-owns-refresh",
            )
            return false
        }
        val refreshToken = store.read()
        if (refreshToken == null) {
            record(
                operation,
                caller,
                if (current == null) "signed-out" else "cached",
                "store",
                false,
                started,
                detail = "no-refresh-token",
            )
            return false
        }
        if (!online()) {
            record(
                operation,
                caller,
                "unreachable",
                "store",
                false,
                started,
                detail = if (current == null) "offline" else "offline · snapshot",
            )
            return false
        }
        return when (val outcome = refresher.refresh(refreshToken)) {
            is RefreshOutcome.Renewed -> {
                adopt(outcome.pair, Source.Device)
                record(operation, caller, "refreshed", "network", true, started)
                true
            }
            RefreshOutcome.Refused -> {
                signOutLocked()
                record(operation, caller, "refused", "network", true, started)
                false
            }
            is RefreshOutcome.Unreachable -> {
                record(
                    operation,
                    caller,
                    "unreachable",
                    "network",
                    true,
                    started,
                    detail = listOfNotNull(outcome.detail, if (current != null) "snapshot" else null)
                        .joinToString(" · "),
                )
                false
            }
        }
    }

    private suspend fun renewLocked(seenGeneration: Int, caller: String): Boolean {
        val started = System.nanoTime()
        if (generation != seenGeneration && accessToken != null) {
            record("refresh", caller, "reused", "memory", false, started, detail = "generation-changed")
            return true
        }

        // The document may have rotated the chain since the request was sent.
        val adopted = syncDocumentLocked()
        val current = snapshotLocked()
        if (adopted && current != null && isFresh(current)) {
            record("refresh", caller, "adopted", "cookie", false, started)
            return true
        }

        // One chain, one writer at a time: while a live page is in front it owns
        // the chain, and a rotation here would spend the token it is holding.
        // The bundled document has no page-side cookie client, so it never
        // takes the ownership flag.
        if (livePageOwnsRefresh()) {
            record(
                "refresh",
                caller,
                if (current == null) "signed-out" else "blocked",
                if (adopted) "cookie" else "memory",
                false,
                started,
                detail = "live-page-owns-refresh",
            )
            return false
        }

        val refreshToken = store.read()
        if (refreshToken == null) {
            record("refresh", caller, "signed-out", "store", false, started, detail = "no-refresh-token")
            return false
        }
        if (!online()) {
            record("refresh", caller, "unreachable", "store", false, started, detail = "offline")
            return false
        }
        return when (val outcome = refresher.refresh(refreshToken)) {
            is RefreshOutcome.Renewed -> {
                adopt(outcome.pair, Source.Device)
                record("refresh", caller, "refreshed", "network", true, started)
                true
            }
            // The server said this token is spent. Keeping it would only ask the
            // same question again on the next request, and the page's copy of the
            // same chain is spent too.
            RefreshOutcome.Refused -> {
                signOutLocked()
                record("refresh", caller, "refused", "network", true, started)
                false
            }
            // The question was never answered. The token may still be good, so a
            // failed refresh on a dead network must not sign anyone out.
            is RefreshOutcome.Unreachable -> {
                record(
                    "refresh",
                    caller,
                    "unreachable",
                    "network",
                    true,
                    started,
                    detail = outcome.detail,
                )
                false
            }
        }
    }

    /**
     * Adopts a session, from either client. A pair the app minted is written to
     * the jar; a pair read from the jar is not written back to itself.
     */
    private suspend fun adopt(pair: TokenPair, source: Source) {
        accessToken = pair.accessToken
        accessExpiresAt = pair.expiresAt
        this.source = source
        pair.raw?.let { raw ->
            runCatching { Json.parseToJsonElement(raw).jsonObject["user"]?.jsonObject?.toString() }
                .getOrNull()
                ?.let { userJson = it }
        }
        store.write(pair.refreshToken)
        val adopted = Identity.of(pair.userId)
        val previous = identity ?: remembered
        if (previous != null && previous != adopted) {
            // An account switch ends the previous identity's native sensitive
            // and Local Store partitions before the new account's rows can open
            // (#2584, #2620).
            readCache?.clearIdentity(previous.key)
            localStore?.clearIdentity(previous.key)
            runCatching { pendingStore?.clear() }
        }
        identity = adopted
        remembered = adopted
        identities.write(adopted)
        generation += 1

        if (source == Source.Device) publish(pair)
        publishStateLocked()
    }

    /** Writes a session the app minted into the jar, so the page starts signed in. */
    private suspend fun publish(pair: TokenPair) {
        val raw = pair.raw ?: return
        document?.write(
            DocumentSession(
                raw = raw,
                accessToken = pair.accessToken,
                refreshToken = pair.refreshToken,
                userId = pair.userId,
                expiresAt = pair.expiresAt,
            )
        )
    }

    private suspend fun syncDocumentLocked(): Boolean {
        val jar = document ?: return false
        val stored =
            jar.read() ?: run {
                if (source == Source.Document) signOutLocked()
                return false
            }

        val current = identity
        val differentUser = current != null && current != Identity.of(stored.userId)
        val newer = stored.expiresAt > accessExpiresAt
        if (source != Source.None && !differentUser && !newer) return false

        adopt(
            TokenPair(
                accessToken = stored.accessToken,
                refreshToken = stored.refreshToken,
                userId = stored.userId,
                expiresAt = stored.expiresAt,
                raw = stored.raw,
            ),
            Source.Document,
        )
        return true
    }

    private suspend fun signOutLocked() {
        val leaving = identity ?: remembered
        readCache?.let { cache ->
            if (leaving != null) cache.clearIdentity(leaving.key) else cache.clearAll()
        }
        localStore?.let { store ->
            if (leaving != null) store.clearIdentity(leaving.key) else store.clearAll()
        }
        accessToken = null
        accessExpiresAt = 0
        identity = null
        remembered = null
        source = Source.None
        userJson = null
        store.clear()
        runCatching { pendingStore?.clear() }
        identities.clear()
        generation += 1
        document?.clear()
        publishStateLocked()
    }

    private fun snapshotLocked(): Snapshot? {
        val token = accessToken ?: return null
        val userId = (identity as? Identity.User)?.id ?: return null
        return Snapshot(token, userId, accessExpiresAt, generation, userJson)
    }

    /**
     * Reports only usable session states. An expired cookie adopted on the way to
     * a refresh is not a live session yet; publishing it would paint the page as
     * online before the server has renewed the token.
     */
    private fun publishStateLocked() {
        val current = snapshotLocked()
        if (current != null && !isFresh(current)) return
        for (listener in stateListeners) {
            runCatching { listener(current) }
        }
    }

    private fun record(
        operation: String,
        caller: String,
        result: String,
        source: String,
        network: Boolean,
        startedNanos: Long,
        detail: String? = null,
    ) {
        val elapsedMs = ((System.nanoTime() - startedNanos) / 1_000_000L).coerceAtLeast(0)
        diagnostics?.record(
            operation = operation,
            caller = caller,
            result = result,
            source = source,
            network = network,
            durationMs = elapsedMs,
            liveDocumentOwner = livePageOwnsRefresh(),
            detail = detail,
        )
    }

    companion object {
        /** Refresh a minute before the JWT's own expiry, matching the page's margin. */
        const val REFRESH_SKEW_SECONDS = 60L
    }
}
