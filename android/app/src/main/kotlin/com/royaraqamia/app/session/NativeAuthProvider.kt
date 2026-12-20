package com.royaraqamia.app.session

import android.content.Context
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.net.Connectivity

/**
 * The process's one [NativeAuth] (#2509): the WebView bridge, the activity that
 * receives the `royar://auth` return and the shell's launch path all resolve
 * the same session.
 *
 * Its refresh token and pending PKCE verifier are sealed with the shared key
 * holder (`rr-session-refresh`, [SessionKeyStore]), the same alias and cipher the
 * bundled sensitive read cache uses (#2584, ADR-0285). The pending verifier
 * lives under its own preference key so a rotation of one cannot open the
 * other's blobs.
 */
object NativeAuthProvider {
    @Volatile
    private var instance: NativeAuth? = null

    @JvmStatic
    fun get(context: Context): NativeAuth {
        instance?.let { return it }
        synchronized(this) {
            instance?.let { return it }
            val app = context.applicationContext
            val holder = SessionKeyStore.holder(app)
            val cache = SessionKeyStore.cache(app)
            val clearSharedCache: () -> Unit = { cache.clearAll() }
            val storage = SharedPreferencesStorage(app)
            val store =
                EncryptedTokenStore(
                    storage = storage,
                    cipher = holder,
                    onUnreadable = clearSharedCache,
                )
            val pending =
                EncryptedTokenStore(
                    storage = storage,
                    cipher = holder,
                    key = SessionKeyHolder.PENDING_PKCE_KEY,
                    onUnreadable = clearSharedCache,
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
                    readCache = cache,
                    pendingStore = pending,
                    localStore = SessionKeyStore.localStore(app),
                )
            val auth =
                NativeAuth(
                    session = session,
                    grant = SupabasePasswordGrant(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    store = store,
                    oauth = SupabaseOAuth(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    pendingStore = pending,
                    online = { Connectivity.isOnline(app) },
                )
            instance = auth
            return auth
        }
    }

    /** The process's shared sensitive-read store, for the WebView bridge. */
    @JvmStatic
    fun sensitiveCache(context: Context): SensitiveReadCache =
        SessionKeyStore.cache(context.applicationContext)
}
