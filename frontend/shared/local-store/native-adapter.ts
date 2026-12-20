import type {
  LocalStoreAdapter,
  LocalStoreKey,
  RecordChange,
} from '@/frontend/shared/local-store/adapter';
import type { NewOutboxEntry, OutboxEntry, OutboxPage } from '@/frontend/shared/local-store/outbox';

/**
 * The native encrypted adapter skeleton (#2620).
 *
 * The seam is the narrow asynchronous bridge every operation crosses; the
 * bundled shell will install a bridge backed by the Keystore-keyed native
 * database in Phase 1, and no product store changes when it does. Until that
 * bridge is selected, the web origin keeps `indexeddb-adapter.ts` and older
 * shells without a bridge keep their existing path.
 *
 * Nothing here calls a synchronous bridge method: the main thread only awaits
 * promises, matching the no-blocking-JS-bridge rule in #2620.
 */
export interface NativeLocalStoreOpenRequest {
  /** Identity-scoped database name, e.g. `notes__user:<id>`. */
  name: string;
  /** Object store name -> key path, for portions of the schema the bridge needs. */
  stores?: Readonly<Record<string, string>>;
}

export interface NativeLocalStoreBridge {
  open(request: NativeLocalStoreOpenRequest): Promise<void>;
  close(request: { name: string }): Promise<void>;
  readAll(request: { name: string; store: string }): Promise<unknown[]>;
  getOne(request: { name: string; store: string; key: LocalStoreKey }): Promise<unknown | null>;
  commitChanges(request: {
    name: string;
    changes: readonly RecordChange[];
    intent?: NewOutboxEntry;
  }): Promise<boolean>;
  delete(request: {
    name: string;
    store: string;
    keys: readonly LocalStoreKey[];
  }): Promise<boolean>;
  clear(request: { name: string; stores: readonly string[] }): Promise<boolean>;
  getOutbox(request: { name: string; page?: OutboxPage }): Promise<OutboxEntry[]>;
  getOutboxEntry(request: { name: string; seq: number }): Promise<OutboxEntry | null>;
  putOutboxEntries(request: { name: string; entries: readonly OutboxEntry[] }): Promise<boolean>;
  deleteOutboxEntries(request: { name: string; seqs: readonly number[] }): Promise<boolean>;
}

/**
 * Opens an identity's native partition and exposes it through the seam.
 *
 * A closed adapter stops forwarding to the bridge, exactly as IndexedDB's
 * closed connection stops touching the database.
 */
export async function openNativeLocalStoreAdapter(
  bridge: NativeLocalStoreBridge,
  options: NativeLocalStoreOpenRequest
): Promise<LocalStoreAdapter> {
  await bridge.open(options);
  let closed = false;
  const name = options.name;

  return {
    name,

    get isClosed(): boolean {
      return closed;
    },

    close(): void {
      if (closed) return;
      closed = true;
      void bridge.close({ name }).catch(() => undefined);
    },

    async readAll<T>(store: string): Promise<T[]> {
      if (closed) return [];
      return (await bridge.readAll({ name, store })) as T[];
    },

    async getOne<T>(store: string, key: LocalStoreKey): Promise<T | null> {
      if (closed) return null;
      return (await bridge.getOne({ name, store, key })) as T | null;
    },

    async commitChanges(changes, intent): Promise<boolean> {
      if (closed) return false;
      return bridge.commitChanges({ name, changes, intent });
    },

    async delete(store: string, keys: readonly LocalStoreKey[]): Promise<boolean> {
      if (closed) return false;
      return bridge.delete({ name, store, keys });
    },

    async clear(stores: readonly string[]): Promise<boolean> {
      if (closed) return false;
      return bridge.clear({ name, stores });
    },

    async getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
      if (closed) return [];
      return bridge.getOutbox({ name, page });
    },

    async getOutboxEntry(seq: number): Promise<OutboxEntry | null> {
      if (closed) return null;
      return bridge.getOutboxEntry({ name, seq });
    },

    async putOutboxEntries(entries: readonly OutboxEntry[]): Promise<boolean> {
      if (closed) return false;
      return bridge.putOutboxEntries({ name, entries });
    },

    async deleteOutboxEntries(seqs: readonly number[]): Promise<boolean> {
      if (closed) return false;
      return bridge.deleteOutboxEntries({ name, seqs });
    },
  };
}
