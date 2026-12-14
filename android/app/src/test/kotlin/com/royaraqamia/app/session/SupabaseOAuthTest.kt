package com.royaraqamia.app.session

import com.royaraqamia.app.net.HttpResponse
import com.royaraqamia.app.support.RecordingTransport
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The provider half of the auth seam (#2509): PKCE and the code exchange. */
class SupabaseOAuthTest {
    private val authUrl = "https://project.supabase.co/auth/v1"

    @Test
    fun `the challenge is the RFC 7636 S256 transform of the verifier`() {
        val verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        val digest =
            java.security.MessageDigest.getInstance("SHA-256")
                .digest(verifier.toByteArray(Charsets.US_ASCII))

        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", SupabaseOAuth.base64Url(digest))
    }

    @Test
    fun `a minted pair is URL-safe and padded out of the query`() {
        val oauth = SupabaseOAuth(authUrl, "anon-key", random = { ByteArray(64) { 0x7f } })

        val pair = oauth.newPkcePair()

        assertTrue(pair.verifier.none { it == '+' || it == '/' || it == '=' })
        assertTrue(pair.challenge.none { it == '+' || it == '/' || it == '=' })
        assertEquals(86, pair.verifier.length)
        assertEquals(43, pair.challenge.length)
    }

    @Test
    fun `exchange sends the grant with the sealed verifier`() = runBlocking {
        val body =
            """{"access_token":"access-1","refresh_token":"refresh-1","expires_in":3600,"user":{"id":"u-1"}}"""
        val transport = RecordingTransport { HttpResponse(200, body) }
        val oauth = SupabaseOAuth(authUrl, "anon-key", transport)

        val outcome = oauth.exchange("code-1", "verifier-1")

        assertTrue(outcome is ProviderExchangeOutcome.SignedIn)
        val request = transport.requests.single()
        assertEquals("POST", request.method)
        assertEquals("$authUrl/token?grant_type=pkce", request.url)
        assertEquals("anon-key", request.headers["apikey"])
        assertTrue(request.body.orEmpty().contains("\"auth_code\":\"code-1\""))
        assertTrue(request.body.orEmpty().contains("\"code_verifier\":\"verifier-1\""))
    }

    @Test
    fun `a refused exchange is a refusal, not an outage`() = runBlocking {
        val oauth =
            SupabaseOAuth(authUrl, "anon-key", RecordingTransport { HttpResponse(400, "{}") })

        assertEquals(ProviderExchangeOutcome.Refused, oauth.exchange("code-1", "verifier-1"))
    }
}
