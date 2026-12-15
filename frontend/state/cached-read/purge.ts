import {
  clearPersistedIdentity,
  readPersistedIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { clearMemoryCache, clearMemoryIdentity } from './memory';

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
}
