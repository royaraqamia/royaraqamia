package com.royaraqamia.app.store.local

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class SqliteLocalStorePersistenceTest {
    private lateinit var context: Context
    private lateinit var databaseName: String
    private lateinit var persistence: SqliteLocalStorePersistence

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        databaseName = "large-local-store-${System.nanoTime()}.db"
        File(context.getDatabasePath(databaseName).path).delete()
        persistence = SqliteLocalStorePersistence(context, databaseName)
    }

    @After
    fun tearDown() {
        persistence.close()
        context.deleteDatabase(databaseName)
    }

    @Test
    fun `reads sealed values larger than a cursor window`() {
        val partition = "chats__user:u1"
        val sealedValue = "sealed:v1:" + "A".repeat(3_000_000)

        persistence.putRecord(partition, "media", "s:out:1:0", sealedValue)

        assertEquals(sealedValue, persistence.getRecord(partition, "media", "s:out:1:0")?.sealedValue)
        val all = persistence.listRecords(partition, "media")
        assertEquals(1, all.size)
        assertEquals("s:out:1:0", all[0].key)
        assertEquals(sealedValue, all[0].sealedValue)
    }

    @Test
    fun `a missing record reads as null rather than SQLiteDoneException`() {
        val partition = "habitflow__user:u1"

        assertNull(persistence.getRecord(partition, "meta", "s:syncCursor"))
        assertEquals(emptyList<SealedLocalRecord>(), persistence.listRecords(partition, "meta"))
    }

    @Test
    fun `reads multiple keys and returns null for a missing one`() {
        val partition = "linksnap__user:u1"
        persistence.putRecord(partition, "meta", "s:a", "sealed:v1:first")
        persistence.putRecord(partition, "meta", "s:c", "sealed:v1:third")

        val rows = persistence.listRecords(partition, "meta")

        assertEquals(listOf("s:a", "s:c"), rows.map { it.key })
        assertEquals(listOf("sealed:v1:first", "sealed:v1:third"), rows.map { it.sealedValue })
        assertNull(persistence.getRecord(partition, "meta", "s:b"))
    }
}
