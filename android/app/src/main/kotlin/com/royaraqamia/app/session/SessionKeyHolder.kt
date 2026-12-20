package com.royaraqamia.app.session

data class KeyRotationResult(
    val authBlobsPreserved: Int,
    val authBlobsDropped: Int,
)

/**
 * The one holder for the session alias `rr-session-refresh` (#2584, ADR-0285).
 *
 * The refresh token, the pending PKCE verifier and every sealed sensitive-read
 * entry share this cipher and its lifecycle. The holder also owns rotation: the
 * small auth blobs are opened under the old key and re-sealed under the new one,
 * while the disposable sensitive cache is discarded rather than migrated. If an
 * old blob cannot be opened (a lost or invalidated key), it is removed so the
 * member signs in again and no stale-generation blob remains readable.
 *
 * A test supplies a fake [SharedKeyCipher]; the shipped implementation is
 * [KeystoreTokenCipher].
 */
class SessionKeyHolder(
    private val storage: KeyValueStorage,
    initial: SharedKeyCipher,
    private val authKeys: List<String> =
        listOf(EncryptedTokenStore.REFRESH_TOKEN_KEY, PENDING_PKCE_KEY),
) : SharedKeyCipher {
    private var current: SharedKeyCipher = initial
    private var cache: SensitiveReadCache? = null
    private var localStoreClear: (() -> Unit)? = null

    @Synchronized
    fun attachCache(cache: SensitiveReadCache) {
        this.cache = cache
    }

    /** The unified Local Store is sealed by this holder too; rotation drops it. */
    @Synchronized
    fun attachLocalStore(clear: () -> Unit) {
        this.localStoreClear = clear
    }

    @Synchronized
    override fun seal(plainToken: String): String = current.seal(plainToken)

    @Synchronized
    override fun open(sealedToken: String): String = current.open(sealedToken)

    @Synchronized
    override fun seal(plainText: String, associatedData: ByteArray): String =
        current.seal(plainText, associatedData)

    @Synchronized
    override fun open(sealed: String, associatedData: ByteArray): String =
        current.open(sealed, associatedData)

    /**
     * Moves the holder to [newCipher]: re-seals the auth blobs that still open
     * under the old key, drops the ones that do not, and empties the sensitive
     * cache instead of re-encrypting ciphertext.
     */
    @Synchronized
    fun rotate(newCipher: SharedKeyCipher): KeyRotationResult {
        var preserved = 0
        var dropped = 0
        for (key in authKeys) {
            val raw = storage.read(key) ?: continue
            val plain = runCatching { current.open(raw) }.getOrNull()
            if (plain == null) {
                storage.remove(key)
                dropped += 1
            } else {
                storage.write(key, newCipher.seal(plain))
                preserved += 1
            }
        }
        cache?.clearAll()
        localStoreClear?.invoke()
        current = newCipher
        return KeyRotationResult(preserved, dropped)
    }

    companion object {
        const val PENDING_PKCE_KEY = "rr:session:pkce:v1"
    }
}
