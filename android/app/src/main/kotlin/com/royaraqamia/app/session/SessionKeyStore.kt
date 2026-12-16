package com.royaraqamia.app.session

import android.content.Context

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

    @JvmStatic
    @Synchronized
    fun holder(context: Context): SessionKeyHolder = ensure(context).first

    @JvmStatic
    @Synchronized
    fun cache(context: Context): SensitiveReadCache = ensure(context).second

    private fun ensure(context: Context): Pair<SessionKeyHolder, SensitiveReadCache> {
        val existingHolder = holder
        val existingCache = cache
        if (existingHolder != null && existingCache != null) return existingHolder to existingCache

        val app = context.applicationContext
        val createdHolder =
            SessionKeyHolder(
                storage = SharedPreferencesStorage(app),
                initial = KeystoreTokenCipher(),
            )
        val createdCache = SensitiveReadCache(SqliteSensitiveCacheStore(app), createdHolder)
        createdHolder.attachCache(createdCache)
        holder = createdHolder
        cache = createdCache
        return createdHolder to createdCache
    }

    /** Tests use this between cases; the process never needs to drop the holder. */
    @JvmStatic
    @Synchronized
    fun resetForTests() {
        holder = null
        cache = null
    }
}
