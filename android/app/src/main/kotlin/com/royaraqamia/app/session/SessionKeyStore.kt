package com.royaraqamia.app.session

import android.content.Context
import com.royaraqamia.app.store.local.EncryptedLocalStore
import com.royaraqamia.app.store.local.SqliteLocalStorePersistence

/**
 * The process's one shared key holder and sensitive-read cache (#2584).
 *
 * Both the bundled auth bridge's [NativeAuthProvider] and the legacy native
 * [com.royaraqamia.app.AppGraph] resolve the same holder and the same SQLite
 * store. That is what makes one alias, one rotation and one sign-out purge hold
 * across the document path and the headless worker path.
 */
object SessionKeyStore {
    @Volatile
    private var holder: SessionKeyHolder? = null

    @Volatile
    private var cache: SensitiveReadCache? = null

    @Volatile
    private var localStore: EncryptedLocalStore? = null

    @JvmStatic
    @Synchronized
    fun holder(context: Context): SessionKeyHolder = ensure(context).first

    @JvmStatic
    @Synchronized
    fun cache(context: Context): SensitiveReadCache = ensure(context).second

    @JvmStatic
    @Synchronized
    fun localStore(context: Context): EncryptedLocalStore = ensure(context).third

    private fun ensure(context: Context): Triple<SessionKeyHolder, SensitiveReadCache, EncryptedLocalStore> {
        val existingHolder = holder
        val existingCache = cache
        val existingLocal = localStore
        if (existingHolder != null && existingCache != null && existingLocal != null) {
            return Triple(existingHolder, existingCache, existingLocal)
        }

        val app = context.applicationContext
        val createdHolder =
            SessionKeyHolder(
                storage = SharedPreferencesStorage(app),
                initial = KeystoreTokenCipher(),
            )
        val createdCache = SensitiveReadCache(SqliteSensitiveCacheStore(app), createdHolder)
        createdHolder.attachCache(createdCache)
        val createdLocal = EncryptedLocalStore(SqliteLocalStorePersistence(app), createdHolder)
        createdHolder.attachLocalStore { createdLocal.clearAll() }
        holder = createdHolder
        cache = createdCache
        localStore = createdLocal
        return Triple(createdHolder, createdCache, createdLocal)
    }

    /** Tests use this between cases; the process never needs to drop the holder. */
    @JvmStatic
    @Synchronized
    fun resetForTests() {
        holder = null
        cache = null
        localStore = null
    }
}
