package com.royaraqamia.app

import android.content.Context
import com.royaraqamia.app.api.ApiClient
import com.royaraqamia.app.net.Connectivity
import com.royaraqamia.app.quran.QuranWriteTransport
import com.royaraqamia.app.session.AndroidDocumentCookies
import com.royaraqamia.app.session.DocumentForeground
import com.royaraqamia.app.session.DocumentSessionCookie
import com.royaraqamia.app.session.EncryptedTokenStore
import com.royaraqamia.app.session.Session
import com.royaraqamia.app.session.SessionKeyStore
import com.royaraqamia.app.session.SharedPreferencesStorage
import com.royaraqamia.app.session.SignInOutcome
import com.royaraqamia.app.session.SupabasePasswordGrant
import com.royaraqamia.app.session.SupabaseTokenRefresher
import com.royaraqamia.app.store.PreferencesIdentityStorage
import com.royaraqamia.app.store.blogpress.BlogpressWriteTransport
import com.royaraqamia.app.store.chats.ChatsWriteTransport
import com.royaraqamia.app.store.flashcards.FlashcardsWriteTransport
import com.royaraqamia.app.store.habitflow.HabitWriteTransport
import com.royaraqamia.app.store.linksnap.KeystoreLinkPasswordCipher
import com.royaraqamia.app.store.linksnap.LinksnapWriteTransport
import com.royaraqamia.app.store.local.EncryptedProductOutbox
import com.royaraqamia.app.store.notes.NotesWriteTransport
import com.royaraqamia.app.store.outbox.DrainReport
import com.royaraqamia.app.store.spendtrack.SpendtrackWriteTransport

/**
 * The app's composition root (#501, #2620).
 *
 * The shell is the bundled web document, so the graph builds only what the shell
 * and its background worker share: the one session, the HTTP client and every
 * product's encrypted Outbox drain. The hidden native screens are gone; the
 * unified encrypted Local Store is the app's only durable product store.
 */
class AppGraph private constructor(
    val session: Session,
    private val grant: SupabasePasswordGrant,
    private val encryptedNotes: EncryptedProductOutbox,
    private val encryptedSpendtrack: EncryptedProductOutbox,
    private val encryptedLinksnap: EncryptedProductOutbox,
    private val encryptedFlashcards: EncryptedProductOutbox,
    private val encryptedHabitflow: EncryptedProductOutbox,
    private val encryptedQuran: EncryptedProductOutbox,
    private val encryptedBlogpress: EncryptedProductOutbox,
    private val encryptedChats: EncryptedProductOutbox,
) {
    /** Whether a request can be sent right now, without waiting on a refresh. */
    val signedIn: Boolean
        get() = session.signedIn

    /** Restores a stored refresh token; nothing else belongs on the launch path. */
    suspend fun start(): Boolean = session.start()

    /**
     * One drain of every product's queue, for a launch or a radio that came back
     * (#650, #653, #2620). Only the unified encrypted Local Store is drained.
     */
    suspend fun drainOutbox(): DrainReport {
        // A guest's queues wait for a sign-in rather than being sent as nobody
        // (ADR-0027), so there is nothing to send and no store worth opening for
        // a launch that has no identity yet.
        if (!signedIn) return DrainReport(replayed = 0, pending = 0, failed = 0)

        val noteStore = encryptedNotes.drain()
        val spend = encryptedSpendtrack.drain()
        val links = encryptedLinksnap.drain()
        val cards = encryptedFlashcards.drain()
        val habit = encryptedHabitflow.drain()
        val quranStore = encryptedQuran.drain()
        val posts = encryptedBlogpress.drain()
        val chatLines = encryptedChats.drain()
        return DrainReport(
            replayed =
                noteStore.replayed + spend.replayed + links.replayed + cards.replayed +
                    habit.replayed + quranStore.replayed + posts.replayed + chatLines.replayed,
            pending =
                noteStore.pending + spend.pending + links.pending + cards.pending +
                    habit.pending + quranStore.pending + posts.pending + chatLines.pending,
            failed =
                noteStore.failed + spend.failed + links.failed + cards.failed +
                    habit.failed + quranStore.failed + posts.failed + chatLines.failed,
        )
    }

    /** What the device owes, product by product, without sending anything (#651). */
    suspend fun outboxStatus(): DrainReport {
        val noteStore = encryptedNotes.status()
        val spend = encryptedSpendtrack.status()
        val links = encryptedLinksnap.status()
        val cards = encryptedFlashcards.status()
        val habit = encryptedHabitflow.status()
        val quranStore = encryptedQuran.status()
        val posts = encryptedBlogpress.status()
        val chatLines = encryptedChats.status()
        return DrainReport(
            replayed = 0,
            pending =
                noteStore.pending + spend.pending + links.pending + cards.pending +
                    habit.pending + quranStore.pending + posts.pending + chatLines.pending,
            failed =
                noteStore.failed + spend.failed + links.failed + cards.failed +
                    habit.failed + quranStore.failed + posts.failed + chatLines.failed,
        )
    }

    /** Signs in with a password grant, for the debug outbox drill. */
    suspend fun signIn(email: String, password: String): SignInOutcome {
        val outcome = grant.signIn(email, password)
        if (outcome is SignInOutcome.SignedIn) session.signIn(outcome.pair)
        return outcome
    }

    /** Ends the session and forgets its identity pointer (#948). */
    suspend fun signOut() {
        session.signOut()
    }

    /** Releases this graph; a worker builds one per run. */
    fun close() = Unit

    companion object {
        fun create(context: Context, siteUrl: String, authUrl: String, anonKey: String): AppGraph {
            val holder = SessionKeyStore.holder(context)
            val sensitiveCache = SessionKeyStore.cache(context)
            val store =
                EncryptedTokenStore(
                    SharedPreferencesStorage(context),
                    holder,
                    onUnreadable = { sensitiveCache.clearAll() },
                )
            val documentCookies =
                AndroidDocumentCookies(
                    origin = siteUrl,
                    storageKey = DocumentSessionCookie.storageKey(authUrl),
                )
            val session =
                Session(
                    store = store,
                    refresher = SupabaseTokenRefresher(authUrl, anonKey),
                    identities = PreferencesIdentityStorage(context),
                    document = documentCookies,
                    documentVisible = { DocumentForeground.visible() },
                    readCache = sensitiveCache,
                    localStore = SessionKeyStore.localStore(context),
                )
            val client = ApiClient(siteUrl, session)

            val signedIn = { session.signedIn }
            val online = { Connectivity.isOnline(context) }
            val encryptedStore = SessionKeyStore.localStore(context)
            fun outbox(
                product: String,
                requestFor: (com.royaraqamia.app.store.outbox.OutboxIntentRow) -> com.royaraqamia.app.store.outbox.WriteRequest?,
            ): EncryptedProductOutbox =
                EncryptedProductOutbox(
                    store = encryptedStore,
                    product = product,
                    identity = { session.storeIdentity },
                    client = client,
                    signedIn = signedIn,
                    online = online,
                    requestFor = requestFor,
                )

            val linkPasswordCipher = KeystoreLinkPasswordCipher()
            return AppGraph(
                session = session,
                grant = SupabasePasswordGrant(authUrl, anonKey),
                encryptedNotes = outbox(NotesWriteTransport.PRODUCT, NotesWriteTransport::requestFor),
                encryptedSpendtrack =
                    outbox(SpendtrackWriteTransport.PRODUCT, SpendtrackWriteTransport::requestFor),
                encryptedLinksnap =
                    outbox(LinksnapWriteTransport.PRODUCT) { entry ->
                        LinksnapWriteTransport.requestFor(entry, linkPasswordCipher)
                    },
                encryptedFlashcards =
                    outbox(FlashcardsWriteTransport.PRODUCT, FlashcardsWriteTransport::requestFor),
                encryptedHabitflow =
                    outbox(HabitWriteTransport.PRODUCT, HabitWriteTransport::requestFor),
                encryptedQuran = outbox(QuranWriteTransport.PRODUCT, QuranWriteTransport::requestFor),
                encryptedBlogpress =
                    outbox(BlogpressWriteTransport.PRODUCT, BlogpressWriteTransport::requestFor),
                encryptedChats = outbox(ChatsWriteTransport.PRODUCT, ChatsWriteTransport::requestFor),
            )
        }
    }
}
