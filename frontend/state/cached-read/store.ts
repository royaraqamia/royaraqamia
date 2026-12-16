import { acquireLocalStore, closeLocalStore } from '@/frontend/shared/local-store/connection';
import {
  promisifyRequest,
  transactionDone,
  type LocalStoreMigration,
} from '@/frontend/shared/local-store/idb';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import { requestPersistentStorageOnce } from '@/frontend/shared/persistent-storage';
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
/** The list window: entries older than this are dropped by the idle boot prune. */
export const READ_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * The assistant's name and face are identity facts, not list rows: the prune
 * keeps them however old they are (ADR-0268).
 */
export const IDENTITY_FACT_KEY_PREFIX = 'assistant:';
const EVICT_TO = 0.9;
const TARGET_ENTRIES = Math.floor(READ_CACHE_MAX_ENTRIES * EVICT_TO);
const TARGET_BYTES = Math.floor(READ_CACHE_MAX_BYTES * EVICT_TO);

export function isIdentityFactKey(key: string): boolean {
  return key.startsWith(IDENTITY_FACT_KEY_PREFIX);
}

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
  // The first durable open is the supported context: a committed cache write
  // is the gesture browsers weigh for persistence, and a refusal is not an
  // error (ADR-0268, #2407).
  requestPersistentStorageOnce();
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

function isQuotaExceeded(error: unknown): boolean {
  let candidate: unknown = error;
  for (let depth = 0; depth < 4 && candidate; depth += 1) {
    const row = candidate as { name?: unknown; code?: unknown; cause?: unknown };
    if (row.name === 'QuotaExceededError' || row.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
    if (row.code === 22 || row.code === 1014) return true;
    candidate = row.cause;
  }
  return false;
}

async function writeOnce<T>(
  identity: LocalIdentity,
  idb: IDBFactory,
  key: string,
  version: number,
  entry: CachedEntry<T>,
  bytes: number
): Promise<boolean> {
  const lease = await leaseFor(identity, idb);
  try {
    return await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      try {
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

          for (const row of rows) {
            if (count <= TARGET_ENTRIES && total <= TARGET_BYTES) break;
            // The answer this call just wrote is the newest read; it is never
            // the first thing an eviction drops.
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
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // The transaction already settled; its error is the one that matters.
        }
        throw error;
      }
    }, false);
  } finally {
    lease.close();
  }
}

/** Evicts least-recently-accessed rows down to 90% of both ceilings (#2407). */
async function evictToTarget(identity: LocalIdentity, idb: IDBFactory): Promise<void> {
  const lease = await leaseFor(identity, idb);
  try {
    await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      const entries = transaction.objectStore(ENTRIES);
      const index = transaction.objectStore(INDEX);
      const meta = transaction.objectStore(META);

      const rows = (await promisifyRequest(index.getAll())) as IndexRow[];
      rows.sort((left, right) => left.accessedAt - right.accessedAt);
      let count = rows.length;
      let total = rows.reduce((sum, row) => sum + row.bytes, 0);

      for (const row of rows) {
        if (count <= TARGET_ENTRIES && total <= TARGET_BYTES) break;
        entries.delete(row.key);
        index.delete(row.key);
        count -= 1;
        total -= row.bytes;
      }

      putUsage(meta, count, total);
      await transactionDone(transaction);
    }, undefined);
  } finally {
    lease.close();
  }
}

/**
 * Writes one answer to the durable tier. A value too large to be a screen — or
 * one the structured clone cannot take — returns false and keeps the memory and
 * snapshot tiers as the only copies, which is the correct failure for a cache:
 * the surface still works, it just does not survive the next boot in full.
 *
 * A storage quota refusal evicts least-recently-accessed rows down to 90% of
 * the ceilings and retries once; a second refusal drops the write without
 * throwing into the page (#2407).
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

  try {
    return await writeOnce(identity, idb, key, version, entry, bytes);
  } catch (error) {
    if (!isQuotaExceeded(error)) throw error;
    try {
      await evictToTarget(identity, idb);
    } catch {
      return false;
    }
    try {
      return await writeOnce(identity, idb, key, version, entry, bytes);
    } catch (retryError) {
      if (isQuotaExceeded(retryError)) return false;
      throw retryError;
    }
  }
}

export interface PruneStoreOptions {
  /** Entries older than this are dropped unless they are identity facts. */
  maxAgeMs?: number;
  /** Keys currently on screen that the sweep must leave alone. */
  keep?: readonly string[];
  /** Clock for tests; defaults to `Date.now()`. */
  now?: number;
}

/**
 * The idle boot prune (#2407): drops entries older than the 30-day list window,
 * keeps the identity-fact entries and any key a live route is showing, and
 * rewrites the usage record to match. Mirrors `pruneSnapshots` for the durable
 * tier; unlike that one it has to walk entries to read each row's `updatedAt`.
 */
export async function pruneStoreEntries(
  identity: LocalIdentity,
  options: PruneStoreOptions = {},
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<number> {
  const idb = factoryOrNull(factory);
  if (!idb) return 0;
  if (!(await databaseExists(idb, databaseName(identity)))) return 0;

  const maxAgeMs = options.maxAgeMs ?? READ_CACHE_MAX_AGE_MS;
  const now = options.now ?? Date.now();
  const keep = new Set(options.keep ?? []);

  const lease = await leaseFor(identity, idb);
  try {
    return await lease.run(async (db) => {
      const transaction = db.transaction([ENTRIES, INDEX, META], 'readwrite');
      const entries = transaction.objectStore(ENTRIES);
      const index = transaction.objectStore(INDEX);
      const meta = transaction.objectStore(META);

      const rows = (await promisifyRequest(entries.getAll())) as EntryRow<unknown>[];
      let dropped = 0;
      let count = 0;
      let total = 0;

      for (const row of rows) {
        const expired =
          Number.isFinite(maxAgeMs) &&
          now - row.updatedAt > maxAgeMs &&
          !keep.has(row.key) &&
          !isIdentityFactKey(row.key);
        if (expired) {
          entries.delete(row.key);
          index.delete(row.key);
          dropped += 1;
        } else {
          count += 1;
          total += row.bytes;
        }
      }

      putUsage(meta, count, total);
      await transactionDone(transaction);
      return dropped;
    }, 0);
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
