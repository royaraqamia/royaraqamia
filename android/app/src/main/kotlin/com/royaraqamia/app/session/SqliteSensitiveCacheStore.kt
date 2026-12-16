package com.royaraqamia.app.session

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * The app-private SQLite file behind [SensitiveReadCache] (#2584).
 *
 * Not WebView IndexedDB and not SharedPreferences XML: large sealed payloads
 * belong in a database with a bounded, transactional contract. The file stores
 * only the sealed payload and the non-PII metadata the cache contract already
 * needs — identity namespace, key, shape version, update stamp, byte size and
 * LRU access stamp. The Keystore key inside the payload never leaves the
 * session key holder.
 */
class SqliteSensitiveCacheStore(
    context: Context,
    databaseName: String = DATABASE_NAME,
) : SQLiteOpenHelper(context.applicationContext, databaseName, null, SCHEMA_VERSION),
    SensitiveCacheStore {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE $TABLE (
                identity TEXT NOT NULL,
                cache_key TEXT NOT NULL,
                version INTEGER NOT NULL,
                sealed_payload TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                bytes INTEGER NOT NULL,
                accessed_at INTEGER NOT NULL,
                PRIMARY KEY (identity, cache_key, version)
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Version 1 is the first schema. A future shape change is a migration
        // beside the holder's rotation story, never a silent drop of entries.
    }

    override fun get(identity: String, key: String, version: Int): SensitiveCacheRow? {
        readableDatabase
            .query(
                TABLE,
                COLUMNS,
                "identity = ? AND cache_key = ? AND version = ?",
                arrayOf(identity, key, version.toString()),
                null,
                null,
                null,
                "1",
            )
            .use { cursor ->
                if (!cursor.moveToFirst()) return null
                return cursor.toRow()
            }
    }

    override fun put(row: SensitiveCacheRow) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete(
                TABLE,
                "identity = ? AND cache_key = ?",
                arrayOf(row.identity, row.key),
            )
            val values =
                ContentValues().apply {
                    put("identity", row.identity)
                    put("cache_key", row.key)
                    put("version", row.version)
                    put("sealed_payload", row.sealedPayload)
                    put("updated_at", row.updatedAt)
                    put("bytes", row.bytes)
                    put("accessed_at", row.accessedAt)
                }
            db.insertWithOnConflict(TABLE, null, values, SQLiteDatabase.CONFLICT_REPLACE)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun touch(identity: String, key: String, version: Int, accessedAt: Long) {
        val values = ContentValues().apply { put("accessed_at", accessedAt) }
        writableDatabase.update(
            TABLE,
            values,
            "identity = ? AND cache_key = ? AND version = ?",
            arrayOf(identity, key, version.toString()),
        )
    }

    override fun delete(identity: String, key: String) {
        writableDatabase.delete(
            TABLE,
            "identity = ? AND cache_key = ?",
            arrayOf(identity, key),
        )
    }

    override fun deleteIdentity(identity: String) {
        writableDatabase.delete(TABLE, "identity = ?", arrayOf(identity))
    }

    override fun deleteAll() {
        writableDatabase.delete(TABLE, null, null)
    }

    override fun rows(identity: String): List<SensitiveCacheRow> {
        val out = ArrayList<SensitiveCacheRow>()
        readableDatabase
            .query(
                TABLE,
                COLUMNS,
                "identity = ?",
                arrayOf(identity),
                null,
                null,
                "accessed_at ASC, cache_key ASC",
            )
            .use { cursor ->
                while (cursor.moveToNext()) out.add(cursor.toRow())
            }
        return out
    }

    private fun Cursor.toRow(): SensitiveCacheRow =
        SensitiveCacheRow(
            identity = getString(getColumnIndexOrThrow("identity")),
            key = getString(getColumnIndexOrThrow("cache_key")),
            version = getInt(getColumnIndexOrThrow("version")),
            sealedPayload = getString(getColumnIndexOrThrow("sealed_payload")),
            updatedAt = getLong(getColumnIndexOrThrow("updated_at")),
            bytes = getInt(getColumnIndexOrThrow("bytes")),
            accessedAt = getLong(getColumnIndexOrThrow("accessed_at")),
        )

    companion object {
        const val DATABASE_NAME = "rr-sensitive-cache.db"
        private const val SCHEMA_VERSION = 1
        private const val TABLE = "sensitive_read_cache"
        private val COLUMNS =
            arrayOf(
                "identity",
                "cache_key",
                "version",
                "sealed_payload",
                "updated_at",
                "bytes",
                "accessed_at",
            )
    }
}
