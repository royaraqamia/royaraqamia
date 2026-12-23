package com.royaraqamia.app.session

import android.content.Context
import android.os.PowerManager
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.net.Connectivity

/**
 * The process's one session coordinator and [NativeAuth] adapter (#2509).
 *
 * The coordinator is the single owner of the refresh chain in the app: the
 * WebView bridge, the shell launcher, the context's outbox and the background
 * worker all resolve the same [Session] instance through this object. Nothing
 * else constructs a `Session`, so a refresh token cannot be rotated by two
 * independent in-memory sessions and a cold-start restore is single-flight.
 *
 * Its refresh token and pending PKCE verifier are sealed with the shared key
 * holder (`rr-session-refresh`, [SessionKeyStore]), the same alias and cipher the
 * bundled sensitive read cache uses (#2584, ADR-0285). The pending verifier
 * lives under its own preference key so a rotation of one cannot open the
 * other's blobs.
 */
object NativeAuthProvider {
    private data class Built(
        val session: Session,
        val auth: NativeAuth,
        val diagnostics: SessionDiagnostics,
    )

    @Volatile
    private var built: Built? = null

    @JvmStatic
    fun get(context: Context): NativeAuth = ensure(context).auth

    /** The one process-scoped coordinator shared by every native caller. */
    @JvmStatic
    fun session(context: Context): Session = ensure(context).session

    /** The persisted session trail the diagnostics screen reads. */
    @JvmStatic
    fun diagnostics(context: Context): SessionDiagnostics = ensure(context).diagnostics

    private fun ensure(context: Context): Built {
        built?.let { return it }
        synchronized(this) {
            built?.let { return it }
            val app = context.applicationContext
            val holder = SessionKeyStore.holder(app)
            val cache = SessionKeyStore.cache(app)
            val storage = SharedPreferencesStorage(app)
            val store =
                EncryptedTokenStore(
                    storage = storage,
                    cipher = holder,
                    onUnreadable = { cache.clearAll() },
                )
            val pending =
                EncryptedTokenStore(
                    storage = storage,
                    cipher = holder,
                    key = SessionKeyHolder.PENDING_PKCE_KEY,
                    onUnreadable = { cache.clearAll() },
                )
            val diagnostics =
                SessionDiagnostics(
                    storage = storage,
                    powerSaveMode = {
                        (app.getSystemService(Context.POWER_SERVICE) as? PowerManager)
                            ?.isPowerSaveMode == true
                    },
                )
            val session =
                Session(
                    store = store,
                    refresher = SupabaseTokenRefresher(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    identities = com.royaraqamia.app.store.PreferencesIdentityStorage(app),
                    // The bundle's native session also publishes the site's
                    // `@supabase/ssr` cookie for the live origin. Remote routes
                    // (notably `/admin`) are server-authorised pages on
                    // `https://royaraqamia.com`; without the cookie a member
                    // signed in on the bundled origin crossed into the site as
                    // a guest and was redirected to `/auth/login`. A device
                    // sign-in or refresh writes the cookie, sign-out clears it,
                    // and a session the live page rotated is adopted before any
                    // native refresh (#2509, #1194).
                    document =
                        AndroidDocumentCookies(
                            origin = BuildConfig.SITE_URL,
                            storageKey =
                                DocumentSessionCookie.storageKey(BuildConfig.SUPABASE_AUTH_URL),
                        ),
                    // Only a live-origin page owns the refresh chain while it is
                    // in front. The bundled document has no page-side cookie
                    // client, so native is the only refresher there.
                    livePageOwnsRefresh = { DocumentForeground.livePageOwnsRefresh() },
                    readCache = cache,
                    pendingStore = pending,
                    localStore = SessionKeyStore.localStore(app),
                    online = { Connectivity.isOnline(app) },
                    diagnostics = diagnostics,
                )
            val auth =
                NativeAuth(
                    session = session,
                    grant = SupabasePasswordGrant(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    store = store,
                    oauth = SupabaseOAuth(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    pendingStore = pending,
                )
            val created = Built(session, auth, diagnostics)
            built = created
            return created
        }
    }

    /** The process's shared sensitive-read store, for the WebView bridge. */
    @JvmStatic
    fun sensitiveCache(context: Context): SensitiveReadCache =
        SessionKeyStore.cache(context.applicationContext)
}
