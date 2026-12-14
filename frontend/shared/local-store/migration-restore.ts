import { blogpressStoreMigrations } from '@/frontend/api/blogpress/local-store';
import { chatsStoreMigrations } from '@/frontend/api/chats/local-store';
import { draftsStoreMigrations } from '@/frontend/api/drafts/local-store';
import { flashcardsStoreMigrations } from '@/frontend/api/flashcards/local-store';
import { habitStoreMigrations } from '@/frontend/api/habitflow/local-store';
import { leadsStoreMigrations } from '@/frontend/api/leads/local-store';
import { linksnapStoreMigrations } from '@/frontend/api/linksnap/local-store';
import { notesStoreMigrations } from '@/frontend/api/notes/local-store';
import { quranStoreMigrations } from '@/frontend/api/quran/local-store';
import { spendtrackStoreMigrations } from '@/frontend/api/spendtrack/local-store';
import { openLocalStore, type LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import {
  DeviceMigrationUploadSchema,
  type DeviceMigrationDatabase,
  type DeviceMigrationPayload,
} from '@/shared/contracts/device-migration';

/**
 * Writes one pulled migration payload into the bundle origin's Local Store
 * (#2514, ADR-0283).
 *
 * The payload carries raw object-store records, so this module is the generic
 * half of the restore: it opens each database through the product's own
 * forward-only migration chain (which creates the stores with the right key
 * paths), then `put()`s every record in one transaction per database. A record
 * carries its own key, so a second attempt overwrites the same row instead of
 * duplicating it, and an interrupted attempt leaves either the whole database
 * or none of it.
 *
 * It is imported only by the migration script (`bundle-migrate.js`) — never by
 * a screen — so all ten products' schema definitions stay out of the documents'
 * asset budget.
 */

/** One product's database prefix and its schema chain. */
export const DEVICE_MIGRATION_RESTORE_CHAINS: Readonly<
  Record<string, readonly LocalStoreMigration[]>
> = {
  habitflow: habitStoreMigrations,
  spendtrack: spendtrackStoreMigrations,
  linksnap: linksnapStoreMigrations,
  blogpress: blogpressStoreMigrations,
  quran: quranStoreMigrations,
  leads: leadsStoreMigrations,
  chats: chatsStoreMigrations,
  drafts: draftsStoreMigrations,
  notes: notesStoreMigrations,
  flashcards: flashcardsStoreMigrations,
};

export class DeviceMigrationRestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceMigrationRestoreError';
  }
}

function productOf(databaseName: string): string {
  const separator = databaseName.indexOf('__');
  if (separator <= 0) {
    throw new DeviceMigrationRestoreError(`database "${databaseName}" has no product prefix`);
  }
  return databaseName.slice(0, separator);
}

function writeStores(
  db: IDBDatabase,
  database: DeviceMigrationDatabase
): Promise<{ stores: number; records: number }> {
  if (database.stores.length === 0) return Promise.resolve({ stores: 0, records: 0 });

  const present = new Set(Array.from(db.objectStoreNames));
  for (const store of database.stores) {
    if (!present.has(store.name)) {
      throw new DeviceMigrationRestoreError(
        `database "${database.name}" has no store "${store.name}"`
      );
    }
  }

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      database.stores.map((store) => store.name),
      'readwrite'
    );
    transaction.oncomplete = () =>
      resolve({
        stores: database.stores.length,
        records: database.stores.reduce((total, store) => total + store.records.length, 0),
      });
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('restore transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('restore transaction aborted'));

    try {
      for (const store of database.stores) {
        const objectStore = transaction.objectStore(store.name);
        for (const record of store.records) objectStore.put(record);
      }
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // Already aborted by IndexedDB when `put` threw inside the callback.
      }
      reject(error);
    }
  });
}

export interface DeviceMigrationRestoreResult {
  databases: number;
  stores: number;
  records: number;
}

/**
 * Restores one identity's uploaded payload. A record already in the database
 * is overwritten by its own key, so retrying a pull never writes it twice.
 */
export async function restoreDeviceMigrationPayload(
  payload: DeviceMigrationPayload,
  options: { factory?: IDBFactory } = {}
): Promise<DeviceMigrationRestoreResult> {
  const parsed = DeviceMigrationUploadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new DeviceMigrationRestoreError('the pulled payload does not match the contract');
  }

  const factory = options.factory ?? globalThis.indexedDB;
  const total: DeviceMigrationRestoreResult = { databases: 0, stores: 0, records: 0 };

  for (const database of parsed.data.databases) {
    const product = productOf(database.name);
    const migrations = DEVICE_MIGRATION_RESTORE_CHAINS[product];
    if (!migrations) {
      throw new DeviceMigrationRestoreError(`unknown Local Store product "${product}"`);
    }

    const db = await openLocalStore(database.name, migrations, factory);
    try {
      const written = await writeStores(db, database);
      if (written.records > 0) total.databases += 1;
      total.stores += written.stores;
      total.records += written.records;
    } finally {
      db.close();
    }
  }

  return total;
}
