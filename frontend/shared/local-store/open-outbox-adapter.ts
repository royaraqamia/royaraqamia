import { isBundledOrigin } from '@/shared/contracts/app-native';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { LocalStoreConnection } from '@/frontend/shared/local-store/connection';
import { localStoreName, type LocalIdentity } from '@/frontend/shared/local-store/identity';
import { openLocalStore, type LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';

/**
 * Opens an Outbox-only Local Store on the native encrypted adapter when the
 * bundled shell exposes `RoyShellLocalStore`, migrating its existing IndexedDB
 * queue once first (#2620, Phase 2: Leads).
 *
 * This deliberately avoids the full product-store scope: a form's Outbox needs
 * no records, mirror or snapshots, and keeping that graph out of the composer /
 * form chunks prevents the migration helper from growing them. The native
 * bridge and migration modules still load on demand; the web origin and older
 * shells keep the original IndexedDB connection.
 */
export interface OpenOutboxAdapterOptions {
  product: string;
  identity: LocalIdentity;
  migrations: readonly LocalStoreMigration[];
  factory?: IDBFactory;
  nativeVersion: number;
}

async function migrateOutboxFromIndexedDb(
  target: LocalStoreAdapter,
  options: OpenOutboxAdapterOptions,
  name: string
): Promise<void> {
  const factory = options.factory ?? globalThis.indexedDB;
  const databases = (factory as IDBFactory & { databases?: () => Promise<{ name?: string }[]> })
    .databases;
  let names: readonly string[] | null = null;
  if (typeof databases === 'function') {
    try {
      names = (await databases.call(factory))
        .map((row) => row.name)
        .filter((value): value is string => typeof value === 'string');
    } catch {
      names = null;
    }
  }

  const { migrateLocalStoreToAdapter } =
    await import('@/frontend/shared/local-store/migrate-adapter');
  if (names !== null && !names.includes(name)) {
    await migrateLocalStoreToAdapter({
      product: options.product,
      version: options.nativeVersion,
      recordStores: [],
      hasOutbox: true,
      source: null,
      target,
    });
    return;
  }

  const db = await openLocalStore(name, options.migrations, factory);
  try {
    const source = createIndexedDbAdapter(new LocalStoreConnection(db), name);
    await migrateLocalStoreToAdapter({
      product: options.product,
      version: options.nativeVersion,
      recordStores: [],
      hasOutbox: true,
      source,
      target,
    });
  } finally {
    db.close();
  }
}

export async function openOutboxAdapterWithNativeFallback(
  options: OpenOutboxAdapterOptions
): Promise<LocalStoreAdapter> {
  const name = localStoreName(options.product, options.identity);
  if (typeof location !== 'undefined' && isBundledOrigin(location.origin)) {
    try {
      const { openShellNativeLocalStoreAdapter } =
        await import('@/frontend/shared/local-store/native-adapter');
      const native = await openShellNativeLocalStoreAdapter({ name, stores: {} });
      if (native) {
        try {
          await migrateOutboxFromIndexedDb(native, options, name);
          return native;
        } catch {
          native.close();
        }
      }
    } catch {
      // Fall through to the web IndexedDB path below.
    }
  }
  const factory = options.factory ?? globalThis.indexedDB;
  const db = await openLocalStore(name, options.migrations, factory);
  return createIndexedDbAdapter(new LocalStoreConnection(db), name);
}
