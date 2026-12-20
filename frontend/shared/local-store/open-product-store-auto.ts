import { isBundledOrigin } from '@/shared/contracts/app-native';
import {
  openProductStore,
  type LocalStoreScopeBase,
  type ProductStoreOptions,
} from '@/frontend/shared/local-store/open-product-store';

/**
 * The one opener every product store uses (#2620).
 *
 * On a bridge-capable bundled shell it selects the encrypted native adapter and
 * copies that identity's IndexedDB partition once first; on the web, in an older
 * shell, or when native open/migration fails, it keeps the IndexedDB adapter
 * path. The native branch and its migration helpers load on demand, so the web
 * route graph only pays for the fallback it actually runs.
 */
export interface OpenProductStoreAutoOptions extends Omit<ProductStoreOptions, 'adapter'> {
  /** Schema marker written after a successful IndexedDB -> native copy. */
  nativeVersion: number;
  /** Record stores copied from IndexedDB (the Outbox is copied separately). */
  nativeRecordStores: readonly string[];
  /** False for a product with no Outbox store (Drafts); defaults to true. */
  nativeHasOutbox?: boolean;
}

export async function openProductStoreAuto(
  options: OpenProductStoreAutoOptions
): Promise<LocalStoreScopeBase> {
  if (typeof location !== 'undefined' && isBundledOrigin(location.origin)) {
    try {
      const { openProductStoreWithNativeFallback } =
        await import('@/frontend/shared/local-store/select-product-store');
      return await openProductStoreWithNativeFallback(options);
    } catch {
      // Fall through to the web IndexedDB path below.
    }
  }
  return openProductStore(options);
}
