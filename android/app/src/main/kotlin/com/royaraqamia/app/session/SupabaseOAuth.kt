package com.royaraqamia.app.session

import com.royaraqamia.app.contracts.ContractCodec
import com.royaraqamia.app.net.HttpTransport
import com.royaraqamia.app.net.Transport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import java.io.IOException
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom

/** One PKCE pair minted for a provider flow. */
data class PkcePair(val verifier: String, val challenge: String)

/** What a provider callback exchange came to. */
sealed interface ProviderExchangeOutcome {
    data class SignedIn(val pair: TokenPair, val redirectTo: String?) : ProviderExchangeOutcome
    data object Refused : ProviderExchangeOutcome
    data class Unreachable(val detail: String) : ProviderExchangeOutcome
    data class Failed(val message: String) : ProviderExchangeOutcome
}

/**
 * The provider half of sign-in (#2509): a Custom Tab leaves for the provider
 * and returns on `royar://auth/callback`, and the app exchanges the one-time
 * code itself with a PKCE verifier it generated and kept.
 *
 * This is deliberately not the site's `/auth/callback`: that route exchanges
 * the code against the server's cookie jar, which the bundle at
 * `https://localhost` does not have. The verifier is sealed in Keystore-backed
 * storage by [NativeAuth] until the return, so a process death while the
 * Custom Tab is open does not lose it.
 */
class SupabaseOAuth(
    private val authUrl: String,
    private val apiKey: String,
    private val transport: Transport = HttpTransport,
    private val random: () -> ByteArray = { ByteArray(64).also { SecureRandom().nextBytes(it) } },
) {
    fun newPkcePair(): PkcePair {
        val verifier = base64Url(random())
        val digest = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
        return PkcePair(verifier, base64Url(digest))
    }

    /** The GoTrue authorize URL the Custom Tab opens. */
    fun authorizeUrl(provider: String, redirectTo: String, challenge: String): String {
        val query =
            listOf(
                "provider" to provider,
                "redirect_to" to redirectTo,
                "code_challenge" to challenge,
                "code_challenge_method" to "s256",
            ).joinToString("&") { (name, value) -> "$name=${encodeURIComponent(value)}" }
        return "${authUrl.trimEnd('/')}/authorize?$query"
    }

    /** Exchanges the callback's authorization code for a session pair. */
    suspend fun exchange(authCode: String, verifier: String): ProviderExchangeOutcome =
        withContext(Dispatchers.IO) {
            val response =
                try {
                    transport.send(
                        method = "POST",
                        url = "${authUrl.trimEnd('/')}/token?grant_type=pkce",
                        headers = mapOf("apikey" to apiKey, "Content-Type" to "application/json"),
                        body =
                            ContractCodec.json.encodeToString(
                                GoTruePkceRequest(authCode = authCode, codeVerifier = verifier)
                            ),
                    )
                } catch (error: IOException) {
                    return@withContext ProviderExchangeOutcome.Unreachable(
                        error.message ?: "unreachable"
                    )
                }

            if (response.status == 400 || response.status == 401 || response.status == 403) {
                return@withContext ProviderExchangeOutcome.Refused
            }
            if (response.status != 200) {
                return@withContext ProviderExchangeOutcome.Failed("auth answered ${response.status}")
            }

            try {
                val session = ContractCodec.json.decodeFromString<GoTrueSession>(response.body)
                ProviderExchangeOutcome.SignedIn(
                    session.asPair(raw = response.body),
                    redirectTo = null,
                )
            } catch (_: Exception) {
                ProviderExchangeOutcome.Failed("auth answered a body this client cannot read")
            }
        }

    companion object {
        private const val ALPHABET =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

        /** base64url without padding, the PKCE encoding RFC 7636 names. */
        internal fun base64Url(bytes: ByteArray): String {
            val out = StringBuilder((bytes.size * 4 + 2) / 3)
            var buffer = 0
            var bits = 0
            for (byte in bytes) {
                buffer = ((buffer shl 8) or (byte.toInt() and 0xFF)) and 0xFFFFF
                bits += 8
                while (bits >= 6) {
                    out.append(ALPHABET[(buffer shr (bits - 6)) and 0x3F])
                    bits -= 6
                }
            }
            if (bits > 0) out.append(ALPHABET[(buffer shl (6 - bits)) and 0x3F])
            return out.toString()
        }

        /** Percent-encoding as the browser's `encodeURIComponent` writes query values. */
        internal fun encodeURIComponent(value: String): String =
            URLEncoder.encode(value, "UTF-8").replace("+", "%20")
    }
}
