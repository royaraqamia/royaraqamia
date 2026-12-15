package com.royaraqamia.app.session

import android.content.Context
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.net.Connectivity

/**
 * The process's one [NativeAuth] (#2509): the WebView bridge, the activity that
 * receives the `royar://auth` return and the shell's launch path all resolve
 * the same session.
 *
 * Its refresh token and pending PKCE verifier are sealed with the same
 * Keystore-backed key holder as the native app's session (`rr-session-refresh`),
 * which is the key holder #2408 also chooses for the bundled sensitive cache.
 * The pending verifier lives under its own preference key so a rotation of
 * one cannot open the other's blobs.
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
            val store = EncryptedTokenStore(SharedPreferencesStorage(app), KeystoreTokenCipher())
            val session =
                Session(
                    store = store,
                    refresher = SupabaseTokenRefresher(BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY),
                    identities = com.royaraqamia.app.store.PreferencesIdentityStorage(app),
                )
            val pending =
                EncryptedTokenStore(
                    SharedPreferencesStorage(app),
                    KeystoreTokenCipher(),
                    key = "rr:session:pkce:v1",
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
}
