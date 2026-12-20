import type {
  CommitChangesOptions,
  LocalStoreAdapter,
  LocalStoreKey,
  RecordChange,
} from '@/frontend/shared/local-store/adapter';
import {
  admitsWrite,
  OUTBOX_STORE,
  type NewOutboxEntry,
  type OutboxEntry,
  type OutboxPage,
} from '@/frontend/shared/local-store/outbox';

/**
 * An in-memory Local Store adapter for tests and conformance (#2620).
 *
 * It implements the same contract as IndexedDB — named stores, atomic
 * record+Outbox commits, the pending cap, ordered Outbox pages and the closed
 * no-op rule — without a browser database. A product store that passes the
 * same tests on this adapter and on IndexedDB has no hidden dependency on
 * IndexedDB's API, which is what makes a native adapter safe to add.
 */
export interface MemoryAdapterOptions {
  name: string;
  /** Object store name -> key path. Declared stores win; others are inferred. */
  stores?: Readonly<Record<string, string>>;
}

type Row = Record<string, unknown>;

/** IndexedDB structured-clones values at its boundary; tests deserve the same. */
function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

function keyId(key: LocalStoreKey): string {
  return JSON.stringify(key);
}

function inferKeyPath(row: Row): string {
  for (const field of ['key', 'id', 'clientId', 'seq']) {
    if (row[field] !== undefined && row[field] !== null) return field;
  }
  throw new Error('Memory adapter cannot infer a key path for this row');
}

export function createMemoryLocalStoreAdapter(options: MemoryAdapterOptions): LocalStoreAdapter {
  const keyPaths: Record<string, string> = { [OUTBOX_STORE]: 'seq', ...options.stores };
  const stores = new Map<string, Map<string, Row>>();
  let closed = false;
  let nextOutboxSeq = 1;

  const storeMap = (store: string): Map<string, Row> => {
    let map = stores.get(store);
    if (!map) {
      map = new Map();
      stores.set(store, map);
    }
    return map;
  };

  const outboxRows = (): OutboxEntry[] =>
    [...storeMap(OUTBOX_STORE).values()].map((row) => row as unknown as OutboxEntry);

  const withOutboxSeq = (value: unknown): Row => {
    const row = clone(value) as Row;
    if (typeof row.seq === 'number') {
      nextOutboxSeq = Math.max(nextOutboxSeq, row.seq + 1);
    } else {
      row.seq = nextOutboxSeq;
      nextOutboxSeq += 1;
    }
    return row;
  };

  const keyFor = (store: string, row: Row): string => {
    const keyPath = keyPaths[store] ?? inferKeyPath(row);
    const value = row[keyPath];
    if (value === undefined || value === null) {
      throw new Error(`Memory adapter row in ${store} lacks key path ${keyPath}`);
    }
    return keyId(value as LocalStoreKey);
  };

  const readOutbox = (page: OutboxPage = {}): OutboxEntry[] => {
    const { after = 0, limit } = page;
    const rows = outboxRows()
      .filter((entry) => entry.seq > after)
      .sort((a, b) => a.seq - b.seq);
    const bounded = limit === undefined ? rows : rows.slice(0, limit);
    return clone(bounded);
  };

  return {
    name: options.name,

    get isClosed(): boolean {
      return closed;
    },

    close(): void {
      closed = true;
    },

    async readAll<T>(store: string): Promise<T[]> {
      if (closed) return [];
      return clone([...storeMap(store).values()]) as T[];
    },

    async getOne<T>(store: string, key: LocalStoreKey): Promise<T | null> {
      if (closed) return null;
      const row = storeMap(store).get(keyId(key));
      return row ? (clone(row) as T) : null;
    },

    async commitChanges(
      changes: readonly RecordChange[],
      intent?: NewOutboxEntry,
      options?: CommitChangesOptions
    ): Promise<boolean> {
      if (closed) return false;
      const replacedTypes = new Set(options?.replaceOutboxTypes ?? []);
      if (changes.length === 0 && !intent && replacedTypes.size === 0) return true;
      const replacedSeqs = new Set(
        outboxRows()
          .filter((entry) => replacedTypes.has(entry.type))
          .map((entry) => entry.seq)
      );
      if (intent) {
        const pending = outboxRows().filter(
          (entry) => entry.status === 'pending' && !replacedSeqs.has(entry.seq)
        ).length;
        if (!admitsWrite(pending)) return false;
      }

      const writes: Array<{ store: string; mapKey?: string; row?: Row; deleteKey?: string }> = [];
      for (const seq of replacedSeqs) {
        writes.push({ store: OUTBOX_STORE, deleteKey: keyId(seq) });
      }
      for (const change of changes) {
        if ('put' in change) {
          const row =
            change.store === OUTBOX_STORE ? withOutboxSeq(change.put) : (clone(change.put) as Row);
          writes.push({ store: change.store, row, mapKey: keyFor(change.store, row) });
        } else {
          writes.push({ store: change.store, deleteKey: keyId(change.delete) });
        }
      }

      if (intent) {
        const entry = { ...intent, seq: nextOutboxSeq } as Row;
        nextOutboxSeq += 1;
        writes.push({ store: OUTBOX_STORE, row: entry, mapKey: keyId(entry.seq as number) });
      }

      for (const write of writes) {
        const map = storeMap(write.store);
        if (write.deleteKey !== undefined) map.delete(write.deleteKey);
        else if (write.row && write.mapKey !== undefined) map.set(write.mapKey, write.row);
      }
      return true;
    },

    async delete(store: string, keys: readonly LocalStoreKey[]): Promise<boolean> {
      if (closed) return false;
      const map = storeMap(store);
      for (const key of keys) map.delete(keyId(key));
      return true;
    },

    async clear(storesToClear: readonly string[]): Promise<boolean> {
      if (closed) return false;
      for (const store of storesToClear) storeMap(store).clear();
      return true;
    },

    async getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
      if (closed) return [];
      return readOutbox(page);
    },

    async getOutboxEntry(seq: number): Promise<OutboxEntry | null> {
      if (closed) return null;
      const row = storeMap(OUTBOX_STORE).get(keyId(seq));
      return row ? (clone(row) as unknown as OutboxEntry) : null;
    },

    async putOutboxEntries(entries: readonly OutboxEntry[]): Promise<boolean> {
      if (closed) return false;
      const map = storeMap(OUTBOX_STORE);
      for (const entry of entries) {
        const row = clone(entry) as unknown as Row;
        nextOutboxSeq = Math.max(nextOutboxSeq, entry.seq + 1);
        map.set(keyId(entry.seq), row);
      }
      return true;
    },

    async deleteOutboxEntries(seqs: readonly number[]): Promise<boolean> {
      if (closed) return false;
      const map = storeMap(OUTBOX_STORE);
      for (const seq of seqs) map.delete(keyId(seq));
      return true;
    },
  };
}
