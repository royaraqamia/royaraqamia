import { acquireLocalStore, closeLocalStore } from '@/frontend/shared/local-store/connection';
import {
  promisifyRequest,
  transactionDone,
  type LocalStoreMigration,
} from '@/frontend/shared/local-store/idb';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { CachedEntry } from './types';

/**
 * The durable tier: one IndexedDB database per identity, holding every screen's
 * last answer.
 *
 * The synchronous snapshot is bounded to a screenful and lives in
 * `localStorage`; this tier is where the full answer survives a reload. It is
 * read after the first paint and written after every successful read, so the
 * next boot paints the snapshot first and upgrades to this copy when it
 * resolves — never the other way round.
 *
 * The database name carries `__<identity>`, which is the same suffix the Local
 * Store registry uses: `closeIdentityStores` closes this connection when the
 * signed-in account changes, and no account's rows can be read under another's
 * partition. The rows are plaintext, like the Local Store the chats already keep;
 * the synchronous tier is the one that never sees a `sensitive` read, so a
 * personal list is not left in the shared, cleartext snapshot.
 *
 * Bounds are the second half of the contract: 200 entries and 50 MB per
 * identity, evicted least-recently-accessed first down to 90% of the ceiling,
 * and one entry over 256 KB is not persisted at all. A cache that can grow
 * without a ceiling is a storage bug wearing a performance hat.
 */

const ENTRIES = 'entries';
const INDEX = 'index';
const META = 'meta';
const USAGE_KEY = 'usage';

const MIGRATIONS: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate(db) {
      db.createObjectStore(ENTRIES, { keyPath: 'key' });
      db.createObjectStore(INDEX, { keyPath: 'key' });
      db.createObjectStore(META, { keyPath: 'id' });
    },
  },
];

export const READ_CACHE_MAX_ENTRIES = 200;
export const READ_CACHE_MAX_BYTES = 50 * 1024 * 1024;
export const READ_CACHE_MAX_ENTRY_BYTES = 256 * 1024;
const EVICT_TO = 0.9;

interface EntryRow<T> {
  key: string;
  v: number;
  data: T;
  updatedAt: number;
  bytes: number;
}

interface IndexRow {
  key: string;
  accessedAt: number;
  bytes: number;
}

interface UsageRow {
  id: typeof USAGE_KEY;
  count: number;
  bytes: number;
}

/** The read-cache databases this realm has opened, so tests and a hard reset can delete them. */
const openedDatabases = new Set<string>();

function databaseName(identity: LocalIdentity): string {
  return `readcache__${identity}`;
}

function factoryOrNull(factory: IDBFactory | undefined): IDBFactory | null {
  return factory ?? null;
}

async function leaseFor(identity: LocalIdentity, factory: IDBFactory) {
  const name = databaseName(identity);
  openedDatabases.add(name);
  return acquireLocalStore(name, MIGRATIONS, factory);
}

/** UTF-8 bytes, so a budget counts the same thing a quota does. */
function serializedBytes(value: unknown): number | null {
  try {
    const text = JSON.stringify(value);
    if (typeof text !== 'string') return null;
    return new TextEncoder().encode(text).length;
  } catch {
    return null;
  }
}

/** Reads the usage record and writes the one the transaction is about to commit. */
function putUsage(store: IDBObjectStore, count: number, bytes: number): void {
  store.put({
    id: USAGE_KEY,
    count: Math.max(0, count),
    bytes: Math.max(0, bytes),
  } satisfies UsageRow);
}

/**
 * The durable copy for `key`, or `null` when this identity has none (or it is
 * older than `maxAgeMs`, or another shape wrote it). Touches the access stamp
 * so eviction is least-recently-used rather than least-recently-written.
 */
export async function readStoreEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  maxAgeMs: number,
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<CachedEntry<T> | null> {
  const idb = factoryOrNull(factory);
  if (!idb) return null;

  const lease = await leaseFor(identity, idb);
  try {
    return await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      const entries = transaction.objectStore(ENTRIES);
      const index = transaction.objectStore(INDEX);
      const meta = transaction.objectStore(META);

      const row = (await promisifyRequest(entries.get(key))) as EntryRow<T> | undefined;
      const now = Date.now();
      const expired =
        row !== undefined && Number.isFinite(maxAgeMs) && now - row.updatedAt > maxAgeMs;
      if (!row || row.v !== version || expired) {
        if (row) {
          entries.delete(key);
          index.delete(key);
          const usage = (await promisifyRequest(meta.get(USAGE_KEY))) as UsageRow | undefined;
          putUsage(meta, (usage?.count ?? 0) - 1, (usage?.bytes ?? 0) - row.bytes);
        }
        await transactionDone(transaction);
        return null;
      }

      index.put({ key, accessedAt: now, bytes: row.bytes } satisfies IndexRow);
      await transactionDone(transaction);
      return { data: row.data, updatedAt: row.updatedAt } satisfies CachedEntry<T>;
    }, null);
  } finally {
    lease.close();
  }
}

/**
 * Writes one answer to the durable tier. A value too large to be a screen — or
 * one the structured clone cannot take — returns false and keeps the memory and
 * snapshot tiers as the only copies, which is the correct failure for a cache:
 * the surface still works, it just does not survive the next boot in full.
 */
export async function writeStoreEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  entry: CachedEntry<T>,
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<boolean> {
  const idb = factoryOrNull(factory);
  if (!idb) return false;

  const bytes = serializedBytes(entry.data);
  if (bytes === null || bytes > READ_CACHE_MAX_ENTRY_BYTES) return false;

  const lease = await leaseFor(identity, idb);
  try {
    return await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      const entries = transaction.objectStore(ENTRIES);
      const index = transaction.objectStore(INDEX);
      const meta = transaction.objectStore(META);
      const now = Date.now();

      const previous = (await promisifyRequest(index.get(key))) as IndexRow | undefined;
      const usage = (await promisifyRequest(meta.get(USAGE_KEY))) as UsageRow | undefined;
      let count = (usage?.count ?? 0) - (previous ? 1 : 0) + 1;
      let total = (usage?.bytes ?? 0) - (previous?.bytes ?? 0) + bytes;

      entries.put({
        key,
        v: version,
        data: entry.data,
        updatedAt: entry.updatedAt,
        bytes,
      } satisfies EntryRow<T>);
      index.put({ key, accessedAt: now, bytes } satisfies IndexRow);

      if (count > READ_CACHE_MAX_ENTRIES || total > READ_CACHE_MAX_BYTES) {
        const rows = (await promisifyRequest(index.getAll())) as IndexRow[];
        rows.sort((left, right) => left.accessedAt - right.accessedAt);
        const ceiling = Math.floor(READ_CACHE_MAX_BYTES * EVICT_TO);

        for (const row of rows) {
          if (count <= READ_CACHE_MAX_ENTRIES && total <= ceiling) break;
          // The answer this call just wrote is the newest read; it is never the
          // first thing an eviction drops.
          if (row.key === key) continue;
          entries.delete(row.key);
          index.delete(row.key);
          count -= 1;
          total -= row.bytes;
        }
      }

      putUsage(meta, count, total);
      await transactionDone(transaction);
      return true;
    }, false);
  } finally {
    lease.close();
  }
}

/** Forgets one durable answer, adjusting the usage record with it. */
export async function removeStoreEntry(
  identity: LocalIdentity,
  key: string,
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<void> {
  const idb = factoryOrNull(factory);
  if (!idb) return;

  const lease = await leaseFor(identity, idb);
  try {
    await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      const entries = transaction.objectStore(ENTRIES);
      const index = transaction.objectStore(INDEX);
      const meta = transaction.objectStore(META);

      const previous = (await promisifyRequest(index.get(key))) as IndexRow | undefined;
      if (!previous) return;
      const usage = (await promisifyRequest(meta.get(USAGE_KEY))) as UsageRow | undefined;
      entries.delete(key);
      index.delete(key);
      putUsage(meta, (usage?.count ?? 0) - 1, (usage?.bytes ?? 0) - previous.bytes);
      await transactionDone(transaction);
    }, undefined);
  } finally {
    lease.close();
  }
}

/** What the durable tier holds for one identity, as its usage row records it. */
export interface ReadCacheUsage {
  count: number;
  bytes: number;
}

/**
 * The durable tier's count and bytes (#2407). A diagnostic read, not a read
 * path: it opens nothing that does not already exist, so asking the question
 * cannot create an empty database and report a zero the device did not have.
 */
export async function readDurableUsage(
  identity: LocalIdentity,
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<ReadCacheUsage | null> {
  const idb = factoryOrNull(factory);
  if (!idb) return null;
  if (!(await databaseExists(idb, databaseName(identity)))) return { count: 0, bytes: 0 };

  const lease = await leaseFor(identity, idb);
  try {
    return await lease.run(async (db) => {
      const transaction = db.transaction(META, 'readonly');
      const usage = (await promisifyRequest(transaction.objectStore(META).get(USAGE_KEY))) as
        UsageRow | undefined;
      await transactionDone(transaction);
      return { count: usage?.count ?? 0, bytes: usage?.bytes ?? 0 };
    }, null);
  } finally {
    lease.close();
  }
}

async function databaseExists(factory: IDBFactory, name: string): Promise<boolean> {
  if (typeof factory.databases !== 'function') return true;
  try {
    const databases = await factory.databases();
    return databases.some((database) => database.name === name);
  } catch {
    return true;
  }
}

/** Empties one identity's durable tier. Its keys are rebuilt by the next read. */
export async function clearStoreEntries(
  identity: LocalIdentity,
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<void> {
  const idb = factoryOrNull(factory);
  if (!idb) return;

  const lease = await leaseFor(identity, idb);
  try {
    await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      transaction.objectStore(ENTRIES).clear();
      transaction.objectStore(INDEX).clear();
      transaction.objectStore(META).clear();
      await transactionDone(transaction);
    }, undefined);
  } finally {
    lease.close();
  }
}

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const request = factory.deleteDatabase(name);
    // A blocked delete is not a failure worth throwing after the connection was
    // already closed: the next open recreates exactly the same empty schema.
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

/**
 * Deletes every read-cache database this realm opened. The sign-out path uses it
 * for the account that just left, and the test suite uses it between cases so a
 * previous case's rows can never seed the next.
 */
export async function clearAllReadCaches(
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<void> {
  const idb = factoryOrNull(factory);
  if (!idb) return;

  const names = [...openedDatabases];
  openedDatabases.clear();
  await Promise.all(
    names.map(async (name) => {
      await closeLocalStore(name, idb);
      await deleteDatabase(idb, name);
    })
  );
}
