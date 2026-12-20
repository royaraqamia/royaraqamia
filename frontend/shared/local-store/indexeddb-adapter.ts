import type { LocalStoreAdapter, LocalStoreKey } from '@/frontend/shared/local-store/adapter';
import { promisifyRequest, transactionDone } from '@/frontend/shared/local-store/idb';
import {
  admitsWrite,
  OUTBOX_STORE,
  type OutboxEntry,
  type OutboxPage,
} from '@/frontend/shared/local-store/outbox';

/**
 * The one thing the IndexedDB adapter needs from its connection.
 *
 * Both `LocalStoreConnection` (the background drain) and `LocalStoreLease` (a
 * product store) answer it, so the adapter is the same implementation in both
 * realms and the lease's close/version-change rules stay where they were.
 */
export interface IndexedDbRunner {
  readonly isClosed: boolean;
  run<T>(operation: (db: IDBDatabase) => Promise<T>, whenClosed: T): Promise<T>;
  close(): void;
}

function idbKey(key: LocalStoreKey): IDBValidKey {
  if (Array.isArray(key)) return key.map(idbKey) as IDBValidKey[];
  return key as IDBValidKey;
}

/** The web origin's Local Store backend: IndexedDB behind the adapter seam. */
export function createIndexedDbAdapter(
  connection: IndexedDbRunner,
  name: string
): LocalStoreAdapter {
  const read = <T>(store: string): Promise<T[]> =>
    connection.run(async (db) => {
      const transaction = db.transaction(store, 'readonly');
      return promisifyRequest(transaction.objectStore(store).getAll() as IDBRequest<T[]>);
    }, []);

  const putOutboxEntries = (entries: readonly OutboxEntry[]): Promise<boolean> => {
    if (connection.isClosed) return Promise.resolve(false);
    if (entries.length === 0) return Promise.resolve(true);
    return connection.run(async (db) => {
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = transaction.objectStore(OUTBOX_STORE);
      for (const entry of entries) store.put(entry);
      await transactionDone(transaction);
      return true;
    }, false);
  };

  const deleteOutboxEntries = (seqs: readonly number[]): Promise<boolean> => {
    if (connection.isClosed) return Promise.resolve(false);
    if (seqs.length === 0) return Promise.resolve(true);
    return connection.run(async (db) => {
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = transaction.objectStore(OUTBOX_STORE);
      for (const seq of seqs) store.delete(seq);
      await transactionDone(transaction);
      return true;
    }, false);
  };

  return {
    name,

    get isClosed(): boolean {
      return connection.isClosed;
    },

    close(): void {
      connection.close();
    },

    readAll: read,

    getOne<T>(store: string, key: LocalStoreKey): Promise<T | null> {
      return connection.run(async (db) => {
        const transaction = db.transaction(store, 'readonly');
        const value = await promisifyRequest(
          transaction.objectStore(store).get(idbKey(key)) as IDBRequest<T | undefined>
        );
        return value ?? null;
      }, null);
    },

    commitChanges(changes, intent, options) {
      if (connection.isClosed) return Promise.resolve(false);
      const replacedTypes = new Set(options?.replaceOutboxTypes ?? []);
      if (changes.length === 0 && !intent && replacedTypes.size === 0) {
        return Promise.resolve(true);
      }

      const stores = [...new Set(changes.map((change) => change.store))];
      if (intent || replacedTypes.size > 0) stores.push(OUTBOX_STORE);

      return connection.run(
        (db) =>
          new Promise<boolean>((resolve, reject) => {
            const transaction = db.transaction(stores, 'readwrite');
            const outbox =
              intent || replacedTypes.size > 0 ? transaction.objectStore(OUTBOX_STORE) : null;

            transaction.oncomplete = () => resolve(true);
            transaction.onerror = () => reject(transaction.error);
            // A refusal aborts its own transaction: nothing was written, so the
            // caller gets false for the same reason a closed store gives it.
            transaction.onabort = () => resolve(false);

            const write = (): void => {
              for (const change of changes) {
                const objectStore = transaction.objectStore(change.store);
                if ('put' in change) objectStore.put(change.put);
                else objectStore.delete(idbKey(change.delete));
              }
              if (intent && outbox) outbox.put(intent);
            };

            if ((!intent && replacedTypes.size === 0) || !outbox) {
              write();
              return;
            }

            // The cap (#2446) is checked in this transaction, before the row is
            // written, and after singleton intent replacement so replacing a
            // queued position never refuses at the cap. A refusal aborts the
            // transaction, leaving neither the row nor the intent. The probe runs
            // its writes from the cursor's own success callback, so no microtask
            // boundary lets the transaction auto-commit between the read and the
            // write.
            let pending = 0;
            const probe = outbox.openCursor();
            probe.onerror = () => reject(probe.error);
            probe.onsuccess = () => {
              const cursor = probe.result;
              if (cursor) {
                const value = cursor.value as { status?: string; type?: string };
                if (intent && !replacedTypes.has(value.type ?? '') && value.status === 'pending') {
                  pending += 1;
                }
                if (replacedTypes.has(value.type ?? '')) cursor.delete();
                cursor.continue();
                return;
              }
              if (intent && !admitsWrite(pending)) {
                transaction.abort();
                return;
              }
              write();
            };
          }),
        false
      );
    },

    delete(store, keys) {
      if (connection.isClosed) return Promise.resolve(false);
      if (keys.length === 0) return Promise.resolve(true);
      return connection.run(async (db) => {
        const transaction = db.transaction(store, 'readwrite');
        for (const key of keys) transaction.objectStore(store).delete(idbKey(key));
        await transactionDone(transaction);
        return true;
      }, false);
    },

    clear(stores) {
      if (connection.isClosed) return Promise.resolve(false);
      if (stores.length === 0) return Promise.resolve(true);
      return connection.run(async (db) => {
        const transaction = db.transaction(stores, 'readwrite');
        for (const store of stores) transaction.objectStore(store).clear();
        await transactionDone(transaction);
        return true;
      }, false);
    },

    getOutbox(page: OutboxPage = {}): Promise<OutboxEntry[]> {
      return connection.run(async (db) => {
        const { after = 0, limit } = page;
        const transaction = db.transaction(OUTBOX_STORE, 'readonly');
        const store = transaction.objectStore(OUTBOX_STORE);
        const range = IDBKeyRange.lowerBound(after, true);
        const request = limit === undefined ? store.getAll(range) : store.getAll(range, limit);
        return promisifyRequest(request as IDBRequest<OutboxEntry[]>);
      }, []);
    },

    getOutboxEntry(seq: number): Promise<OutboxEntry | null> {
      return connection.run(async (db) => {
        const transaction = db.transaction(OUTBOX_STORE, 'readonly');
        const value = await promisifyRequest(
          transaction.objectStore(OUTBOX_STORE).get(seq) as IDBRequest<OutboxEntry | undefined>
        );
        return value ?? null;
      }, null);
    },

    putOutboxEntries,

    deleteOutboxEntries,
  };
}
