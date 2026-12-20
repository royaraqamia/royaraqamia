import { markStoreOpened } from '@/frontend/shared/perf-marks';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { acquireLocalStore, type LocalStoreLease } from '@/frontend/shared/local-store/connection';
import { localStoreName, type LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';
import { LocalStoreMirror } from '@/frontend/shared/local-store/mirror';
import { createOutboxAccess } from '@/frontend/shared/local-store/outbox-access';
import { createRecordAccess, type RecordAccess } from '@/frontend/shared/local-store/records';
import type { OutboxStore } from '@/frontend/shared/local-store/sync-engine';

/**
 * The open/migrations/close scaffold every product store used to repeat, plus
 * the two halves of the Local Store it already shares: the records
 * (`records.ts`) and the Outbox (`outbox-access.ts`).
 *
 * A product store's `open()` is now this call and a constructor; its `close()`
 * is this scope's close. Its instance keeps only its `PRODUCT`, its store
 * names, its migration chain and its typed methods. The storage backend sits
 * behind the adapter seam (#2620): the web origin opens IndexedDB, and a
 * backend-agnostic store can be handed another adapter without changing.
 */
export interface ProductStoreOptions {
  /** The database prefix — the store's own `PRODUCT` constant. */
  product: string;
  identity: LocalIdentity;
  migrations: readonly LocalStoreMigration[];
  /** Object store name -> the key path the mirror indexes it by (#494). */
  stores?: Readonly<Record<string, string>>;
  /** Stamp a queued intent's id into its payload as `clientId` (Quran). */
  stampClientId?: boolean;
  factory?: IDBFactory;
  /** Use this adapter instead of the origin's IndexedDB backend. */
  adapter?: LocalStoreAdapter;
}

/** The shared surface of a product store scope, whatever backend opened it. */
export interface LocalStoreScopeBase {
  adapter: LocalStoreAdapter;
  mirror: LocalStoreMirror;
  records: RecordAccess;
  outbox: OutboxStore;
  close(): void;
}

export interface ProductStoreScope extends LocalStoreScopeBase {
  /** The lease this holder closes; the shared connection stays open (#494). */
  connection: LocalStoreLease;
}

export interface AdapterStoreScope extends LocalStoreScopeBase {}

export function openProductStore(
  options: ProductStoreOptions & { adapter: LocalStoreAdapter }
): Promise<AdapterStoreScope>;
export function openProductStore(options: ProductStoreOptions): Promise<ProductStoreScope>;
export async function openProductStore(
  options: ProductStoreOptions
): Promise<ProductStoreScope | AdapterStoreScope> {
  // The launch's first store is the one the door's selected app opens, and
  // `commit → rows` has to be divided between the chunk and this (#1639).
  markStoreOpened();

  if (options.adapter) {
    const adapter = options.adapter;
    const mirror = new LocalStoreMirror(adapter.name);
    const records = createRecordAccess(adapter, {
      mirror,
      stores: options.stores,
      stampClientId: options.stampClientId,
    });
    const outbox = createOutboxAccess(adapter, records.notifyWrites);
    return {
      adapter,
      mirror,
      records,
      outbox,
      close: () => adapter.close(),
    };
  }

  const connection = await acquireLocalStore(
    localStoreName(options.product, options.identity),
    options.migrations,
    options.factory ?? globalThis.indexedDB
  );
  const adapter = createIndexedDbAdapter(connection, connection.name);

  const records = createRecordAccess(adapter, {
    mirror: connection.mirror,
    stores: options.stores,
    stampClientId: options.stampClientId,
  });
  const outbox = createOutboxAccess(adapter, records.notifyWrites);

  return {
    connection,
    adapter,
    mirror: connection.mirror,
    records,
    outbox,
    close: () => connection.close(),
  };
}
