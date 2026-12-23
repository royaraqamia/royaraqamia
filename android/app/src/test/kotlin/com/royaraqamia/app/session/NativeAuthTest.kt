package com.royaraqamia.app.session

import com.royaraqamia.app.net.HttpResponse
import com.royaraqamia.app.store.MemoryIdentityStorage
import com.royaraqamia.app.support.RecordingTransport
import com.royaraqamia.app.support.SentRequest
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The bundled auth seam (#2509): password grant, restore, refresh and the
 * provider callback, held to the same Session rules as the native app.
 */
class NativeAuthTest {
    private val authUrl = "https://project.supabase.co/auth/v1"
    private val anonKey = "anon-key"
    private val sessionJson =
        """{"access_token":"access-1","refresh_token":"refresh-1","expires_in":3600,""" +
            """"user":{"id":"user-1","email":"a@example.com"}}"""

    private fun auth(
        store: TokenStore = MemoryTokenStore(),
        pending: TokenStore = MemoryTokenStore(),
        transport: RecordingTransport =
            RecordingTransport { HttpResponse(200, sessionJson) },
        online: () -> Boolean = { true },
    ): NativeAuth =
        NativeAuth(
            session =
                Session(
                    store = store,
                    refresher = SupabaseTokenRefresher(authUrl, anonKey, transport),
                    identities = MemoryIdentityStorage(),
                    online = online,
                ),
            grant = SupabasePasswordGrant(authUrl, anonKey, transport),
            store = store,
            oauth = SupabaseOAuth(authUrl, anonKey, transport),
            pendingStore = pending,
        )

    @Test
    fun `password sign-in keeps the refresh token out of the page snapshot`() = runBlocking {
        val store = MemoryTokenStore()
        val auth = auth(store = store)

        val outcome = auth.signIn("a@example.com", "s3cret")

        assertTrue(outcome is NativeAuthOutcome.SignedIn)
        val state = auth.stateJson()
        assertTrue(state.contains("access-1"))
        assertTrue(state.contains("user-1"))
        assertFalse("the refresh token crossed to the page", state.contains("refresh-1"))
        assertEquals("refresh-1", store.read())
        val json = auth.outcomeJson(outcome)
        assertTrue(json.contains("\"ok\":true"))
        assertTrue(json.contains("\"signedIn\":true"))
    }

    @Test
    fun `a refused password grant stays a refusal`() = runBlocking {
        val auth =
            auth(
                transport = RecordingTransport { HttpResponse(400, """{"error":"invalid_grant"}""") }
            )

        val outcome = auth.signIn("a@example.com", "wrong")

        assertEquals(NativeAuthOutcome.Refused(), outcome)
        assertFalse(auth.stateJson().contains("\"signedIn\":true"))
    }

    @Test
    fun `restore renews from the stored refresh token`() = runBlocking {
        val store = MemoryTokenStore("refresh-1")
        val auth = auth(store = store)

        val outcome = auth.restore()

        assertTrue(outcome is NativeAuthOutcome.SignedIn)
        assertEquals("access-1", (outcome as NativeAuthOutcome.SignedIn).snapshot.accessToken)
        assertEquals("the rotated token is kept", "refresh-1", store.read())
    }

    @Test
    fun `an unreachable restore keeps the sealed token`() = runBlocking {
        val store = MemoryTokenStore("refresh-1")
        val auth = auth(store = store, transport = RecordingTransport { throw java.io.IOException("no radio") })

        val outcome = auth.restore()

        assertTrue(outcome is NativeAuthOutcome.Unreachable)
        assertEquals("refresh-1", store.read())
    }

    @Test
    fun `an offline launch keeps the token without trying the network`() = runBlocking {
        val store = MemoryTokenStore("refresh-1")
        val transport = RecordingTransport { throw AssertionError("offline restore must not call the network") }
        val auth = auth(store = store, transport = transport, online = { false })

        val outcome = auth.restore()

        assertTrue(outcome is NativeAuthOutcome.Unreachable)
        assertEquals("refresh-1", store.read())
        assertTrue(transport.requests.isEmpty())
    }

    @Test
    fun `provider flow stores PKCE, opens the Custom Tab and exchanges the return code`() = runBlocking {
        val pending = MemoryTokenStore()
        val transport =
            RecordingTransport { request: SentRequest ->
                if (request.url.contains("grant_type=pkce")) {
                    HttpResponse(200, sessionJson)
                } else {
                    HttpResponse(500, "unexpected")
                }
            }
        val auth = auth(pending = pending, transport = transport)
        var openedUrl: String? = null

        val started =
            auth.startProvider("google", "/community") { url -> openedUrl = url }

        assertTrue(started is NativeAuthOutcome.Pending)
        assertEquals("/community", (started as NativeAuthOutcome.Pending).redirectTo)
        val url = checkNotNull(openedUrl)
        assertTrue(url.startsWith("$authUrl/authorize?"))
        assertTrue(url.contains("provider=google"))
        assertTrue(url.contains("redirect_to=royar%3A%2F%2Fauth%2Fcallback"))
        assertTrue(url.contains("code_challenge_method=s256"))
        assertNotNull(pending.read())

        val completion = auth.completeProvider("royar://auth/callback?code=code-123")

        assertTrue(completion is ProviderCompletion.SignedIn)
        assertEquals("/community", (completion as ProviderCompletion.SignedIn).redirectTo)
        val exchange = transport.requests.single { it.url.contains("grant_type=pkce") }
        assertEquals("anon-key", exchange.headers["apikey"])
        assertTrue(exchange.body.orEmpty().contains("\"auth_code\":\"code-123\""))
        assertTrue(exchange.body.orEmpty().contains("\"code_verifier\":"))
        assertNull("the pending verifier is cleared after use", pending.read())
    }

    @Test
    fun `a callback with no pending flow is not guessed`() = runBlocking {
        val auth = auth()

        assertEquals(
            ProviderCompletion.NoPending,
            auth.completeProvider("royar://auth/callback?code=code-123"),
        )
    }

    @Test
    fun `only an in-app path can be a provider redirect`() {
        assertEquals("/account", NativeAuth.safeRedirect("/account"))
        assertNull(NativeAuth.safeRedirect("//evil.example"))
        assertNull(NativeAuth.safeRedirect("https://evil.example"))
        assertNull(NativeAuth.safeRedirect("javascript:alert(1)"))
    }
}
