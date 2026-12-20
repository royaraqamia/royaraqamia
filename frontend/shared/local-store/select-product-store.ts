import { isBundledOrigin } from '@/shared/contracts/app-native';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { acquireLocalStore } from '@/frontend/shared/local-store/connection';
import { localStoreName } from '@/frontend/shared/local-store/identity';
import {
  openProductStore,
  type AdapterStoreScope,
  type LocalStoreScopeBase,
  type ProductStoreOptions,
} from '@/frontend/shared/local-store/open-product-store';

/**
 * Opens a product on the native encrypted store when the bundled shell exposes
 * `RoyShellLocalStore`, migrating that identity's IndexedDB partition once
 * first (#2620, Phase 2). On the web, in an older shell, or when the native
 * open/migration fails, it falls back to the existing IndexedDB path without
 * touching the source database.
 *
 * The native bridge and migration modules load on demand: the web origin and
 * non-migrated products never pay for them in their route chunk.
 */
export interface OpenProductStoreWithNativeOptions extends Omit<ProductStoreOptions, 'adapter'> {
  /** Schema marker written after a successful IndexedDB -> native copy. */
  nativeVersion: number;
  /** Record stores copied from IndexedDB (the Outbox is copied separately). */
  nativeRecordStores: readonly string[];
  /** False for a product with no Outbox store (Drafts); defaults to true. */
  nativeHasOutbox?: boolean;
}

async function openNativeAdapter(
  name: string,
  stores: Readonly<Record<string, string>>
): Promise<LocalStoreAdapter | null> {
  if (typeof location === 'undefined' || !isBundledOrigin(location.origin)) return null;
  try {
    const { openShellNativeLocalStoreAdapter } =
      await import('@/frontend/shared/local-store/native-adapter');
    return await openShellNativeLocalStoreAdapter({ name, stores });
  } catch {
    return null;
  }
}

async function indexedDbDatabaseNames(factory: IDBFactory): Promise<readonly string[] | null> {
  const databases = (factory as IDBFactory & { databases?: () => Promise<{ name?: string }[]> })
    .databases;
  if (typeof databases !== 'function') return null;
  try {
    const rows = await databases.call(factory);
    return rows.map((row) => row.name).filter((name): name is string => typeof name === 'string');
  } catch {
    return null;
  }
}

async function migrateFromIndexedDb(
  target: LocalStoreAdapter,
  options: OpenProductStoreWithNativeOptions,
  name: string
): Promise<void> {
  const factory = options.factory ?? globalThis.indexedDB;
  const names = await indexedDbDatabaseNames(factory);
  const { migrateLocalStoreToAdapter } =
    await import('@/frontend/shared/local-store/migrate-adapter');

  if (names !== null && !names.includes(name)) {
    await migrateLocalStoreToAdapter({
      product: options.product,
      version: options.nativeVersion,
      recordStores: options.nativeRecordStores,
      hasOutbox: options.nativeHasOutbox !== false,
      source: null,
      target,
    });
    return;
  }

  const lease = await acquireLocalStore(name, options.migrations, factory);
  try {
    const { createIndexedDbAdapter } =
      await import('@/frontend/shared/local-store/indexeddb-adapter');
    const source = createIndexedDbAdapter(lease, name);
    await migrateLocalStoreToAdapter({
      product: options.product,
      version: options.nativeVersion,
      recordStores: options.nativeRecordStores,
      hasOutbox: options.nativeHasOutbox !== false,
      source,
      target,
    });
  } finally {
    lease.close();
  }
}

export async function openProductStoreWithNativeFallback(
  options: OpenProductStoreWithNativeOptions
): Promise<LocalStoreScopeBase> {
  const { nativeVersion, nativeRecordStores, ...base } = options;
  const native = await openNativeAdapter(
    localStoreName(base.product, base.identity),
    base.stores ?? {}
  );
  if (native) {
    try {
      const scope: AdapterStoreScope = await openProductStore({ ...base, adapter: native });
      await migrateFromIndexedDb(
        native,
        { ...base, nativeVersion, nativeRecordStores },
        localStoreName(base.product, base.identity)
      );
      return scope;
    } catch {
      native.close();
    }
  }
  return openProductStore(base);
}
