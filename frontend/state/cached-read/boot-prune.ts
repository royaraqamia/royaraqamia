import {
  GUEST_IDENTITY,
  readPersistedIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import { listLiveReadKeys } from './registry';
import { pruneStoreEntries } from './store';

/**
 * The idle boot prune of the durable read cache (#2407).
 *
 * The durable tier already drops an expired entry when a surface reads it, but
 * a route nobody opens again stays until the LRU ceiling evicts it. The shell
 * schedules this after hydration, beside `pruneSnapshots`, so the walk never
 * sits on the first paint's critical path. The current identity is the one this
 * device last resolved; live routes register their own keys so a screen on
 * display keeps its copy.
 */

const pruned = new Set<LocalIdentity>();

export async function pruneReadCacheOnBoot(
  identity: LocalIdentity = readPersistedIdentity() ?? GUEST_IDENTITY
): Promise<number> {
  if (pruned.has(identity)) return 0;
  pruned.add(identity);

  try {
    return await pruneStoreEntries(identity, { keep: listLiveReadKeys(identity) });
  } catch {
    // A cache prune is housekeeping: a failed open or transaction is not worth
    // surfacing on a boot.
    return 0;
  }
}

/** Forgets which identities this realm already pruned; tests use it between cases. */
export function resetBootPruneForTests(): void {
  pruned.clear();
}
