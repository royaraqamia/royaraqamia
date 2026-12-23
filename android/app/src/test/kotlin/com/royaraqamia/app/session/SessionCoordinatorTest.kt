package com.royaraqamia.app.session

import com.royaraqamia.app.net.HttpResponse
import com.royaraqamia.app.store.MemoryIdentityStorage
import com.royaraqamia.app.support.RecordingTransport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cold-start session coordinator: one restore/single-flight path
 * shared by the shell, the bridge and the worker, expiry-aware adoption, and
 * origin-scoped refresh ownership.
 */
class SessionCoordinatorTest {
    private val authUrl = "https://project.supabase.co/auth/v1"
    private val anonKey = "anon-key"
    private val refreshedJson =
        """{"access_token":"access-new","refresh_token":"refresh-2","expires_in":3600,""" +
            """"user":{"id":"user-1","email":"a@example.com"}}"""

    private class MapStorage : KeyValueStorage {
        val values = mutableMapOf<String, String>()

        override fun read(key: String): String? = values[key]

        override fun write(key: String, value: String) {
            values[key] = value
        }

        override fun remove(key: String) {
            values.remove(key)
        }
    }

    private class FakeCookies(var session: DocumentSession? = null) : DocumentCookies {
        var writes = 0

        override suspend fun read(): DocumentSession? = session

        override suspend fun write(session: DocumentSession) {
            this.session = session
            writes += 1
        }

        override suspend fun clear() {
            session = null
        }
    }

    private fun documentSession(
        access: String = "doc-access",
        refresh: String = "refresh-1",
        user: String = "user-1",
        expiresAt: Long = 2_000,
    ): DocumentSession =
        DocumentSession(
            raw =
                """{"access_token":"$access","expires_at":$expiresAt,""" +
                    """"refresh_token":"$refresh","user":{"id":"$user"}}""",
            accessToken = access,
            refreshToken = refresh,
            userId = user,
            expiresAt = expiresAt,
        )

    private fun auth(
        session: Session,
        store: TokenStore,
        transport: RecordingTransport,
    ): NativeAuth =
        NativeAuth(
            session = session,
            grant = SupabasePasswordGrant(authUrl, anonKey, transport),
            store = store,
            oauth = SupabaseOAuth(authUrl, anonKey, transport),
            pendingStore = MemoryTokenStore(),
        )

    @Test
    fun `concurrent shell and bridge restores spend one refresh and both sign in`() = runBlocking {
        val transport =
            RecordingTransport {
                Thread.sleep(60)
                HttpResponse(200, refreshedJson)
            }
        val store = MemoryTokenStore("refresh-1")
        val diagnostics = SessionDiagnostics(storage = MapStorage(), wallClockMs = { 1_000 })
        val session =
            Session(
                store = store,
                refresher = SupabaseTokenRefresher(authUrl, anonKey, transport),
                identities = MemoryIdentityStorage(),
                nowSeconds = { 1_500 },
                diagnostics = diagnostics,
            )
        val auth = auth(session, store, transport)

        val outcomes =
            coroutineScope {
                listOf(
                    async(Dispatchers.Default) { auth.restore("shell-launch") },
                    async(Dispatchers.Default) { auth.restore("bridge") },
                ).awaitAll()
            }

        assertTrue(outcomes.all { it is NativeAuthOutcome.SignedIn })
        assertEquals("one refresh even when the shell and page ask at once", 1, transport.hits)
        assertEquals("access-new", session.snapshot()?.accessToken)
        val events = diagnostics.snapshot()
        assertEquals(2, events.size)
        assertEquals(setOf("shell-launch", "bridge"), events.map { it.caller }.toSet())
        assertEquals(setOf("refreshed", "fresh"), events.map { it.result }.toSet())
        assertEquals(1, events.count { it.network })
        assertFalse("no token reaches the diagnostics trail", diagnostics.toJson().contains("access-new"))
        assertFalse(diagnostics.toJson().contains("refresh-2"))
    }

    @Test
    fun `an expired document cookie is adopted and refreshed before it counts as signed in`() =
        runBlocking {
            val transport = RecordingTransport { HttpResponse(200, refreshedJson) }
            val jar = FakeCookies(documentSession(expiresAt = 2_000))
            val store = MemoryTokenStore()
            val session =
                Session(
                    store = store,
                    refresher = SupabaseTokenRefresher(authUrl, anonKey, transport),
                    identities = MemoryIdentityStorage(),
                    document = jar,
                    nowSeconds = { 10_000 },
                )
            val auth = auth(session, store, transport)

            val outcome = auth.restore("bridge")

            assertTrue(outcome is NativeAuthOutcome.SignedIn)
            assertEquals("access-new", (outcome as NativeAuthOutcome.SignedIn).snapshot.accessToken)
            assertEquals(1, transport.hits)
            assertEquals("access-new", jar.session?.accessToken)
            assertEquals("refresh-2", jar.session?.refreshToken)
        }

    @Test
    fun `a fresh document cookie is adopted without spending the refresh token`() = runBlocking {
        val transport =
            RecordingTransport { throw AssertionError("a fresh cookie must not refresh") }
        val jar = FakeCookies(documentSession(expiresAt = 2_000))
        val store = MemoryTokenStore()
        val session =
            Session(
                store = store,
                refresher = SupabaseTokenRefresher(authUrl, anonKey, transport),
                identities = MemoryIdentityStorage(),
                document = jar,
                nowSeconds = { 1_000 },
            )

        assertTrue(session.restore("bridge"))
        assertEquals("doc-access", session.snapshot()?.accessToken)
        assertEquals(0, transport.hits)
        assertEquals(0, jar.writes)
    }

    @Test
    fun `the bundled document lets native refresh while a live page in front keeps ownership`() =
        runBlocking {
            val bundledTransport = RecordingTransport { HttpResponse(200, refreshedJson) }
            val bundledStore = MemoryTokenStore("refresh-1")
            val bundled =
                Session(
                    bundledStore,
                    SupabaseTokenRefresher(authUrl, anonKey, bundledTransport),
                    MemoryIdentityStorage(),
                    livePageOwnsRefresh = { false },
                    nowSeconds = { 10_000 },
                )
            bundled.signIn(
                TokenPair("access-old", "refresh-1", "user-1", expiresAt = 2_000),
                caller = "test",
            )
            val generation = checkNotNull(bundled.attempt()).generation

            assertTrue(bundled.renew(generation, caller = "bridge-refresh"))
            assertEquals("access-new", bundled.snapshot()?.accessToken)
            assertEquals(1, bundledTransport.hits)

            val liveTransport =
                RecordingTransport { throw AssertionError("a live page owns the rotation") }
            val live =
                Session(
                    MemoryTokenStore("refresh-1"),
                    SupabaseTokenRefresher(authUrl, anonKey, liveTransport),
                    MemoryIdentityStorage(),
                    livePageOwnsRefresh = { true },
                    nowSeconds = { 10_000 },
                )
            live.signIn(TokenPair("access-old", "refresh-1", "user-1", expiresAt = 2_000))
            val liveGeneration = checkNotNull(live.attempt()).generation

            assertFalse(live.renew(liveGeneration, caller = "bridge-refresh"))
            assertEquals(0, liveTransport.hits)
        }

    @Test
    fun `restore does not touch the network when the device is offline`() = runBlocking {
        val transport = RecordingTransport { throw AssertionError("offline must not call network") }
        val store = MemoryTokenStore("refresh-1")
        val session =
            Session(
                store,
                SupabaseTokenRefresher(authUrl, anonKey, transport),
                MemoryIdentityStorage(),
                online = { false },
                nowSeconds = { 1_000 },
            )
        val auth = auth(session, store, transport)

        val outcome = auth.restore("bridge")

        assertTrue(outcome is NativeAuthOutcome.Unreachable)
        assertEquals("refresh-1", store.read())
        assertEquals(0, transport.hits)
    }

    @Test
    fun `diagnostics survive a process restart and are bounded`() {
        val storage = MapStorage()
        val first =
            SessionDiagnostics(
                storage = storage,
                powerSaveMode = { true },
                wallClockMs = { 1_000 },
                maxEntries = 2,
            )
        repeat(3) { index ->
            first.record(
                operation = "restore",
                caller = "bridge",
                result = "call-$index",
                source = "memory",
                network = false,
                durationMs = 1,
                liveDocumentOwner = false,
            )
        }

        val replayed = SessionDiagnostics(storage = storage, powerSaveMode = { true })
        val events = replayed.snapshot()

        assertEquals(2, events.size)
        assertEquals(listOf("call-1", "call-2"), events.map { it.result })
        assertTrue(events.all { it.powerSave })
        assertEquals(1_000L, events.first().at)
    }
}
