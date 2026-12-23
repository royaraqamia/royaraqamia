package com.royaraqamia.app.session

import com.royaraqamia.app.net.HttpResponse
import com.royaraqamia.app.store.MemoryIdentityStorage
import com.royaraqamia.app.support.RecordingTransport
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bridge pushes fresh session changes and exposes the bounded trail. */
class ShellAuthBridgeTest {
    private val authUrl = "https://project.supabase.co/auth/v1"
    private val anonKey = "anon-key"
    private val sessionJson =
        """{"access_token":"access-1","refresh_token":"refresh-1","expires_in":3600,""" +
            """"user":{"id":"user-1","email":"a@example.com"}}"""

    @Test
    fun `sign-in pushes the fresh state and diagnostics carry no token or identity`() = runBlocking {
        val transport = RecordingTransport { HttpResponse(200, sessionJson) }
        val store = MemoryTokenStore()
        val diagnostics = SessionDiagnostics()
        val session =
            Session(
                store = store,
                refresher = SupabaseTokenRefresher(authUrl, anonKey, transport),
                identities = MemoryIdentityStorage(),
                diagnostics = diagnostics,
            )
        val auth =
            NativeAuth(
                session = session,
                grant = SupabasePasswordGrant(authUrl, anonKey, transport),
                store = store,
                oauth = SupabaseOAuth(authUrl, anonKey, transport),
            )
        val emitted = mutableListOf<String>()
        val bridge = ShellAuthBridge(auth, { }, emitted::add)

        auth.signIn("a@example.com", "secret")

        assertTrue(emitted.any { it.contains("__royaAuthStateChanged") && it.contains("signedIn") })
        val trail = bridge.diagnostics()
        assertTrue(trail.contains("\"operation\":\"signIn\""))
        assertFalse(trail.contains("access-1"))
        assertFalse(trail.contains("refresh-1"))
        assertFalse(trail.contains("user-1"))
        assertFalse(trail.contains("a@example.com"))

        val beforeClose = emitted.size
        bridge.close()
        auth.signOut()
        assertEquals(beforeClose, emitted.size)
    }
}
