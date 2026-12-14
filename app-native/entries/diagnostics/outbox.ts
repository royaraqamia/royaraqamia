'use client';

import { OUTBOX_STORE } from '@/frontend/shared/local-store/outbox';

/**
 * The outbox depth the diagnostics screen shows (#2503): how many writes each
 * Local Store is still holding for a drain.
 *
 * It is counted from the databases themselves rather than from a product's
 * store, so a product that is broken cannot hide its own backlog. The app's
 * Local Store naming is `<product>__<identity>` (`localStoreName`), and that
 * double underscore is the only filter: the read cache and Capacitor's own
 * databases are not queues.
 */
export interface OutboxStoreDepth {
  /** `<product>__<identity>`, the database's own name. */
  name: string;
  count: number;
}

export interface OutboxDepth {
  total: number;
  stores: OutboxStoreDepth[];
}

const LOCAL_STORE_MARKER = '__';

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name);
    } catch {
      resolve(null);
      return;
    }
    request.onsuccess = () => resolve(request.result);
    // A database another tab is upgrading, or one this document may not read,
    // is not this screen's failure: it reports the queues it could count.
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function countOutbox(factory: IDBFactory, name: string): Promise<number | null> {
  const database = await openDatabase(factory, name);
  if (database === null) return null;
  try {
    if (!database.objectStoreNames.contains(OUTBOX_STORE)) return 0;
    const transaction = database.transaction(OUTBOX_STORE, 'readonly');
    const store = transaction.objectStore(OUTBOX_STORE);
    const count = await promisifyRequest(store.count());
    return count;
  } catch {
    return null;
  } finally {
    database.close();
  }
}

/** Every Local Store's queue depth, and their sum. */
export async function readOutboxDepth(
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<OutboxDepth> {
  if (!factory || typeof factory.databases !== 'function') return { total: 0, stores: [] };

  let names: string[];
  try {
    const databases = await factory.databases();
    names = databases
      .map((database) => database.name)
      .filter(
        (name): name is string => typeof name === 'string' && name.includes(LOCAL_STORE_MARKER)
      );
  } catch {
    return { total: 0, stores: [] };
  }

  const counts = await Promise.all(
    names.map(async (name) => ({ name, count: await countOutbox(factory, name) }))
  );
  const stores = counts.filter(
    (entry): entry is OutboxStoreDepth => entry.count !== null && entry.count > 0
  );
  stores.sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
  return { total: stores.reduce((sum, entry) => sum + entry.count, 0), stores };
}
