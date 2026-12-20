import {
  clearPersistedIdentity,
  readPersistedIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { clearMemoryCache, clearMemoryIdentity } from './memory';
import {
  nativeClearAllSensitive,
  nativeClearSensitiveIdentity,
  usesNativeSensitiveTier,
} from './native-cache';

/**
 * Applies a sibling tab's sign-out purge (ADR-0268, #2405). Loaded on demand so
 * the shell's home-services provider does not carry the cache modules on every
 * route; the message only arrives when an account actually signed out.
 */
export function purgeReadCache(identity: LocalIdentity | null): void {
  if (identity) clearMemoryIdentity(identity);
  else clearMemoryCache();
  clearSnapshots();
  const current = readPersistedIdentity();
  if (current !== null && (identity === null || current === identity)) clearPersistedIdentity();
  // The native sensitive tier is per identity; a cross-tab purge drops that
  // partition too when a shell bridge is present. Auth sign-out already clears
  // it natively, so this is the same purge for a sibling tab and never a gap.
  if (usesNativeSensitiveTier(true)) {
    if (identity) void nativeClearSensitiveIdentity(identity).catch(() => undefined);
    else void nativeClearAllSensitive().catch(() => undefined);
  }
  // The unified native Local Store is per identity too; a sibling sign-out drops
  // that partition behind the screen that left (#2620, Phase 1).
  void import('@/frontend/shared/local-store/native-adapter')
    .then(
      ({ clearNativeLocalStoreIdentity, clearNativeLocalStoreAll, hasNativeLocalStoreBridge }) => {
        if (!hasNativeLocalStoreBridge()) return;
        return identity ? clearNativeLocalStoreIdentity(identity) : clearNativeLocalStoreAll();
      }
    )
    .catch(() => undefined);
}
