package com.royaraqamia.app.session

import org.json.JSONObject
import java.net.URLDecoder

/** One answer a native auth request can give the WebView bridge. */
sealed interface NativeAuthOutcome {
    data class SignedIn(val snapshot: Session.Snapshot) : NativeAuthOutcome
    data object SignedOut : NativeAuthOutcome
    data class Refused(val snapshot: Session.Snapshot? = null) : NativeAuthOutcome
    data class Unreachable(val snapshot: Session.Snapshot? = null, val detail: String? = null) :
        NativeAuthOutcome
    data class Failed(val message: String) : NativeAuthOutcome
    data class Pending(val redirectTo: String?) : NativeAuthOutcome
}

/** What the `royar://auth` return trip came to. */
sealed interface ProviderCompletion {
    data class SignedIn(val snapshot: Session.Snapshot, val redirectTo: String?) : ProviderCompletion
    data object Refused : ProviderCompletion
    data object NoPending : ProviderCompletion
    data class Failed(val message: String) : ProviderCompletion
}

/**
 * The bundled app's auth seam (#2509), the native half.
 *
 * It wraps the existing [Session] rules — access token in memory, refresh token
 * sealed with the Keystore key holder, one refresh however many callers ask —
 * and adds what the WebView document needs: password sign-in through GoTrue, a
 * provider flow in a Custom Tab returning on `royar://auth`, and JSON snapshots
 * with no refresh token in them.
 */
class NativeAuth(
    private val session: Session,
    private val grant: SupabasePasswordGrant,
    private val store: TokenStore,
    private val oauth: SupabaseOAuth,
    private val pendingStore: TokenStore? = null,
) {
    private var fallbackPending: String? = null

    /**
     * Restores a usable session through the one coordinator.
     *
     * The coordinator owns the lock, expiry check and refresh, so concurrent
     * calls from the shell, the document bridge and the background worker all
     * observe one outcome. A remaining `Unreachable` with a snapshot means the
     * token exists but is not fresh; a fresh snapshot is always `SignedIn`.
     */
    suspend fun restore(caller: String = "bridge"): NativeAuthOutcome {
        val ok = session.restore(caller)
        val snapshot = session.snapshot()
        if (ok && snapshot != null) return NativeAuthOutcome.SignedIn(snapshot)
        // A refresh that never reached an answer keeps the sealed token: that is
        // "no radio", not a refusal, and the page retries when online returns.
        if (store.read() != null || snapshot != null) {
            return NativeAuthOutcome.Unreachable(snapshot)
        }
        // A refused restore is a sign-out: the pending PKCE verifier goes too.
        clearPending()
        return NativeAuthOutcome.SignedOut
    }

    suspend fun signIn(email: String, password: String): NativeAuthOutcome {
        return when (val outcome = grant.signIn(email, password)) {
            is SignInOutcome.SignedIn -> {
                session.signIn(outcome.pair, caller = "bridge-signIn")
                session.snapshot()?.let(NativeAuthOutcome::SignedIn)
                    ?: NativeAuthOutcome.Failed("the session did not hold the pair")
            }
            SignInOutcome.Refused -> NativeAuthOutcome.Refused()
            is SignInOutcome.Unreachable ->
                NativeAuthOutcome.Unreachable(detail = outcome.detail)
        }
    }

    suspend fun refresh(seenGeneration: Int): NativeAuthOutcome {
        val ok = session.renew(seenGeneration, caller = "bridge-refresh")
        val snapshot = session.snapshot()
        if (ok && snapshot != null) return NativeAuthOutcome.SignedIn(snapshot)
        if (snapshot != null) return NativeAuthOutcome.Unreachable(snapshot)
        if (store.read() != null) return NativeAuthOutcome.Unreachable(null)
        // A refused refresh also clears the pending provider verifier; the
        // session's own sign-out already cleared the identity's sensitive cache.
        clearPending()
        return NativeAuthOutcome.Refused()
    }

    suspend fun signOut(): NativeAuthOutcome {
        session.signOut(caller = "bridge-signOut")
        clearPending()
        return NativeAuthOutcome.SignedOut
    }

    /**
     * Starts a provider flow: mints a PKCE pair, seals the verifier until the
     * return trip, and hands the authorize URL to the Custom Tab opener.
     */
    fun startProvider(
        provider: String,
        redirectTo: String?,
        openUrl: (String) -> Unit,
    ): NativeAuthOutcome {
        if (provider.isBlank() || !provider.matches(Regex("[a-zA-Z0-9_-]+"))) {
            return NativeAuthOutcome.Failed("unknown provider")
        }
        val pkce = oauth.newPkcePair()
        val redirectPath = safeRedirect(redirectTo)
        val pending =
            JSONObject()
                .put("verifier", pkce.verifier)
                .put("redirectTo", JSONObject.NULL)
                .apply { if (redirectPath != null) put("redirectTo", redirectPath) }
                .toString()
        writePending(pending)
        val url = oauth.authorizeUrl(provider, NATIVE_OAUTH_CALLBACK_URL, pkce.challenge)
        return try {
            openUrl(url)
            NativeAuthOutcome.Pending(redirectPath)
        } catch (error: Exception) {
            clearPending()
            NativeAuthOutcome.Failed(error.message ?: "cannot open the browser")
        }
    }

    /** Finishes the Custom Tab return: exchanges the code and adopts the session. */
    suspend fun completeProvider(callbackUri: String): ProviderCompletion {
        val raw = readPending() ?: return ProviderCompletion.NoPending
        clearPending()

        val query = queryOf(callbackUri)
        query["error"]?.let { error ->
            return ProviderCompletion.Failed(query["error_description"] ?: error)
        }
        val code = query["code"] ?: return ProviderCompletion.Failed("no authorization code")

        val verifier = runCatching { JSONObject(raw).optString("verifier", "") }.getOrDefault("")
        if (verifier.isEmpty()) return ProviderCompletion.Failed("the pending sign-in is unreadable")
        val redirectTo =
            runCatching {
                    val value = JSONObject(raw).opt("redirectTo")
                    if (value == null || value == JSONObject.NULL) null else value.toString()
                }
                .getOrNull()
                ?.let(::safeRedirect)

        return when (val outcome = oauth.exchange(code, verifier)) {
            is ProviderExchangeOutcome.SignedIn -> {
                session.signIn(outcome.pair, caller = "bridge-provider")
                session.snapshot()?.let { ProviderCompletion.SignedIn(it, redirectTo) }
                    ?: ProviderCompletion.Failed("the session did not hold the pair")
            }
            ProviderExchangeOutcome.Refused -> ProviderCompletion.Refused
            is ProviderExchangeOutcome.Unreachable -> ProviderCompletion.Failed(outcome.detail)
            is ProviderExchangeOutcome.Failed -> ProviderCompletion.Failed(outcome.message)
        }
    }

    suspend fun handle(
        method: String,
        payload: String,
        openUrl: (String) -> Unit,
    ): NativeAuthOutcome {
        val body = runCatching { JSONObject(payload.ifBlank { "{}" }) }.getOrElse { JSONObject() }
        return when (method) {
            "restore" -> restore()
            "signIn" ->
                signIn(body.optString("email", ""), body.optString("password", ""))
            "refresh" -> refresh(body.optInt("seenGeneration", 0))
            "signOut" -> signOut()
            "provider" ->
                startProvider(
                    body.optString("provider", ""),
                    if (body.has("redirectTo") && !body.isNull("redirectTo"))
                        body.optString("redirectTo")
                    else null,
                    openUrl,
                )
            else -> NativeAuthOutcome.Failed("unknown auth method")
        }
    }

    /** The bounded, non-secret session trail for the device diagnostics report. */
    fun diagnosticsJson(): String = session.diagnosticsJson()

    /** Registers the bridge's push of session changes to the document. */
    fun addStateListener(listener: (Session.Snapshot?) -> Unit) = session.addStateListener(listener)

    fun removeStateListener(listener: (Session.Snapshot?) -> Unit) = session.removeStateListener(listener)

    /** The in-memory session snapshot as JSON: never contains the refresh token. */
    fun stateJson(snapshot: Session.Snapshot? = session.snapshot()): String {
        val root = JSONObject()
        // An expired snapshot is not a live session to the page; native will
        // renew it on the next restore/refresh before publishing it.
        if (snapshot == null || !session.isFresh(snapshot)) {
            root.put("signedIn", false)
            return root.toString()
        }
        root.put("signedIn", true)
        root.put("accessToken", snapshot.accessToken)
        root.put("expiresAt", snapshot.expiresAt)
        root.put("generation", snapshot.generation)
        root.put("userId", snapshot.userId)
        snapshot.userJson?.let { raw ->
            runCatching { root.put("user", JSONObject(raw)) }
        }
        return root.toString()
    }

    fun outcomeJson(outcome: NativeAuthOutcome): String {
        val root = JSONObject()
        when (outcome) {
            is NativeAuthOutcome.SignedIn -> {
                root.put("ok", true)
                root.put("state", JSONObject(stateJson(outcome.snapshot)))
            }
            NativeAuthOutcome.SignedOut -> {
                root.put("ok", true)
                root.put("state", JSONObject(stateJson(null)))
            }
            is NativeAuthOutcome.Refused -> {
                root.put("ok", false)
                root.put("reason", "refused")
                root.put("state", JSONObject(stateJson(outcome.snapshot)))
            }
            is NativeAuthOutcome.Unreachable -> {
                root.put("ok", false)
                root.put("reason", "unreachable")
                root.put("state", JSONObject(stateJson(outcome.snapshot)))
                outcome.detail?.let { root.put("message", it) }
            }
            is NativeAuthOutcome.Failed -> {
                root.put("ok", false)
                root.put("reason", "failed")
                root.put("message", outcome.message)
                root.put("state", JSONObject(stateJson(null)))
            }
            is NativeAuthOutcome.Pending -> {
                root.put("ok", true)
                root.put("pending", true)
                root.put("state", JSONObject(stateJson()))
                outcome.redirectTo?.let { root.put("redirectTo", it) }
            }
        }
        return root.toString()
    }

    private fun writePending(value: String) {
        val store = pendingStore
        if (store == null) {
            fallbackPending = value
            return
        }
        runCatching { store.write(value) }.onFailure { fallbackPending = value }
    }

    private fun readPending(): String? {
        val store = pendingStore
        return if (store == null) fallbackPending else (store.read() ?: fallbackPending)
    }

    private fun clearPending() {
        fallbackPending = null
        runCatching { pendingStore?.clear() }
    }

    private fun queryOf(uri: String): Map<String, String> {
        val query = uri.substringAfter('?', "").substringBefore('#')
        if (query.isEmpty()) return emptyMap()
        val params = LinkedHashMap<String, String>()
        for (part in query.split('&')) {
            if (part.isEmpty()) continue
            val name = part.substringBefore('=')
            val value = part.substringAfter('=', "")
            val decodedName = runCatching { URLDecoder.decode(name, "UTF-8") }.getOrDefault(name)
            val decodedValue = runCatching { URLDecoder.decode(value, "UTF-8") }.getOrDefault(value)
            params.putIfAbsent(decodedName, decodedValue)
        }
        return params
    }

    companion object {
        /** Mirrors `NATIVE_OAUTH_CALLBACK_URL` in `shared/contracts/auth.ts`. */
        const val NATIVE_OAUTH_CALLBACK_URL = "royar://auth/callback"

        /** Only an in-app path can be the return destination; never a scheme or `//host`. */
        fun safeRedirect(value: String?): String? {
            if (value.isNullOrEmpty()) return null
            if (!value.startsWith("/") || value.startsWith("//")) return null
            if (value.any { it.code <= 0x1f || it.code == 0x7f }) return null
            return value
        }
    }
}
