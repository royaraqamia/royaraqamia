package com.royaraqamia.app.store.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDoneException
import android.database.sqlite.SQLiteOpenHelper
import android.database.sqlite.SQLiteStatement

/**
 * The app-private SQLite file behind [EncryptedLocalStore] (#2620, Phase 1).
 *
 * One database holds every product and identity partition. Records and Outbox
 * entries carry only the sealed `value`/`entry` envelope plus the addressing
 * columns needed to find, page, cap and clear them; no plaintext row or intent
 * payload is written. The `outbox_seq` table keeps each partition's replay key
 * monotonic, so deleting the newest intent can never make a later write reuse
 * its `seq`.
 */
class SqliteLocalStorePersistence(
    context: Context,
    databaseName: String = DATABASE_NAME,
) : SQLiteOpenHelper(context.applicationContext, databaseName, null, SCHEMA_VERSION),
    LocalStorePersistence {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE records (
                partition TEXT NOT NULL,
                store TEXT NOT NULL,
                record_key TEXT NOT NULL,
                sealed_value TEXT NOT NULL,
                PRIMARY KEY (partition, store, record_key)
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE outbox (
                partition TEXT NOT NULL,
                seq INTEGER NOT NULL,
                status TEXT NOT NULL,
                sealed_entry TEXT NOT NULL,
                PRIMARY KEY (partition, seq)
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX outbox_status ON outbox(partition, status)"
        )
        db.execSQL(
            """
            CREATE TABLE outbox_seq (
                partition TEXT PRIMARY KEY NOT NULL,
                next_seq INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Version 1 is the first schema. A future shape change is a migration,
        // never a silent drop of rows.
    }

    override fun <T> transaction(block: () -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val result = block()
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    override fun listRecords(partition: String, store: String): List<SealedLocalRecord> {
        val keys = mutableListOf<String>()
        readableDatabase
            .rawQuery(
                "SELECT record_key FROM records WHERE partition = ? AND store = ? ORDER BY record_key ASC",
                arrayOf(partition, store),
            )
            .use { cursor ->
                while (cursor.moveToNext()) keys.add(cursor.getString(0))
            }
        if (keys.isEmpty()) return emptyList()

        val value =
            readableDatabase.compileStatement(
                "SELECT sealed_value FROM records WHERE partition = ? AND store = ? AND record_key = ? LIMIT 1"
            )
        try {
            return keys.mapNotNull { key ->
                value.clearBindings()
                value.bindString(1, partition)
                value.bindString(2, store)
                value.bindString(3, key)
                val sealed = sealedValueOrNull(value) ?: return@mapNotNull null
                SealedLocalRecord(key, sealed)
            }
        } finally {
            value.close()
        }
    }

    override fun getRecord(partition: String, store: String, key: String): SealedLocalRecord? {
        // sealed_value can hold a queued attachment or video and exceed the
        // 2 MB CursorWindow limit; simpleQueryForString reads it directly.
        val value =
            readableDatabase.compileStatement(
                "SELECT sealed_value FROM records WHERE partition = ? AND store = ? AND record_key = ? LIMIT 1"
            )
        return try {
            value.bindString(1, partition)
            value.bindString(2, store)
            value.bindString(3, key)
            sealedValueOrNull(value)?.let { SealedLocalRecord(key, it) }
        } finally {
            value.close()
        }
    }

    /**
     * `simpleQueryForString` throws [SQLiteDoneException] when the key has no
     * row, which is a normal miss (a missing sync cursor or migration marker),
     * never a failed store read.
     */
    private fun sealedValueOrNull(statement: SQLiteStatement): String? =
        try {
            statement.simpleQueryForString()
        } catch (_: SQLiteDoneException) {
            null
        }

    override fun putRecord(partition: String, store: String, key: String, sealedValue: String) {
        val values =
            ContentValues().apply {
                put("partition", partition)
                put("store", store)
                put("record_key", key)
                put("sealed_value", sealedValue)
            }
        writableDatabase.insertWithOnConflict("records", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun deleteRecord(partition: String, store: String, key: String) {
        writableDatabase.delete(
            "records",
            "partition = ? AND store = ? AND record_key = ?",
            arrayOf(partition, store, key),
        )
    }

    override fun deleteRecords(partition: String, stores: List<String>) {
        if (stores.isEmpty()) return
        val placeholders = stores.joinToString(",") { "?" }
        val args = (listOf(partition) + stores).toTypedArray()
        writableDatabase.delete("records", "partition = ? AND store IN ($placeholders)", args)
    }

    override fun deletePartition(partition: String) {
        val db = writableDatabase
        db.delete("records", "partition = ?", arrayOf(partition))
        db.delete("outbox", "partition = ?", arrayOf(partition))
        db.delete("outbox_seq", "partition = ?", arrayOf(partition))
    }

    override fun listOutbox(partition: String, after: Long, limit: Int?): List<SealedOutboxRow> {
        val rows = mutableListOf<SealedOutboxRow>()
        val args = if (limit == null) arrayOf(partition, after.toString()) else arrayOf(partition, after.toString(), limit.toString())
        val sql =
            "SELECT seq, status, sealed_entry FROM outbox WHERE partition = ? AND seq > ? ORDER BY seq ASC" +
                if (limit == null) "" else " LIMIT ?"
        readableDatabase.rawQuery(sql, args).use { cursor ->
            while (cursor.moveToNext()) {
                rows.add(SealedOutboxRow(cursor.getLong(0), cursor.getString(1), cursor.getString(2)))
            }
        }
        return rows
    }

    override fun getOutboxRow(partition: String, seq: Long): SealedOutboxRow? =
        readableDatabase
            .query(
                "outbox",
                arrayOf("seq", "status", "sealed_entry"),
                "partition = ? AND seq = ?",
                arrayOf(partition, seq.toString()),
                null,
                null,
                null,
                "1",
            )
            .use { cursor ->
                if (!cursor.moveToFirst()) return@use null
                SealedOutboxRow(cursor.getLong(0), cursor.getString(1), cursor.getString(2))
            }

    override fun putOutboxRow(partition: String, seq: Long, status: String, sealedEntry: String) {
        val values =
            ContentValues().apply {
                put("partition", partition)
                put("seq", seq)
                put("status", status)
                put("sealed_entry", sealedEntry)
            }
        writableDatabase.insertWithOnConflict("outbox", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun deleteOutboxRows(partition: String, seqs: List<Long>) {
        if (seqs.isEmpty()) return
        val db = writableDatabase
        for (seq in seqs) db.delete("outbox", "partition = ? AND seq = ?", arrayOf(partition, seq.toString()))
    }

    override fun clearOutbox(partition: String) {
        writableDatabase.delete("outbox", "partition = ?", arrayOf(partition))
    }

    override fun countOutbox(partition: String, status: String): Int =
        readableDatabase
            .rawQuery(
                "SELECT COUNT(*) FROM outbox WHERE partition = ? AND status = ?",
                arrayOf(partition, status),
            )
            .use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else 0
            }

    override fun allocateOutboxSeq(partition: String): Long {
        val db = writableDatabase
        var next = 1L
        db.rawQuery(
            "SELECT next_seq FROM outbox_seq WHERE partition = ?",
            arrayOf(partition),
        ).use { cursor ->
            if (cursor.moveToFirst()) next = cursor.getLong(0)
        }
        val values =
            ContentValues().apply {
                put("partition", partition)
                put("next_seq", next + 1)
            }
        db.insertWithOnConflict("outbox_seq", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        return next
    }

    override fun advanceOutboxSeq(partition: String, next: Long) {
        val db = writableDatabase
        var current = 1L
        db.rawQuery(
            "SELECT next_seq FROM outbox_seq WHERE partition = ?",
            arrayOf(partition),
        ).use { cursor ->
            if (cursor.moveToFirst()) current = cursor.getLong(0)
        }
        if (next <= current) return
        val values =
            ContentValues().apply {
                put("partition", partition)
                put("next_seq", next)
            }
        db.insertWithOnConflict("outbox_seq", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun distinctPartitions(): List<String> {
        val partitions = mutableSetOf<String>()
        readableDatabase
            .rawQuery(
                "SELECT partition FROM records UNION SELECT partition FROM outbox",
                null,
            )
            .use { cursor ->
                while (cursor.moveToNext()) partitions.add(cursor.getString(0))
            }
        return partitions.sorted()
    }

    override fun clearAll() {
        val db = writableDatabase
        db.delete("records", null, null)
        db.delete("outbox", null, null)
        db.delete("outbox_seq", null, null)
    }

    companion object {
        const val DATABASE_NAME = "royaraqamia-local-store.db"
        private const val SCHEMA_VERSION = 1
    }
}
