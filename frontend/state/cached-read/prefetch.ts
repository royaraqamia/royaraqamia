import { writeSnapshot } from '@/frontend/shared/local-store/snapshot';
import { publishReadCache } from './channel';
import { getMemoryPurgeEpoch, readMemoryEntry, writeMemoryEntry } from './memory';
import {
  isAbortError,
  prefetchFilledAt,
  recordPrefetch,
  readStateKey,
  snapshotRouteOf,
  startSharedRead,
  type PrefetchHandle,
} from './registry';
import type { CachedEntry, PrefetchReadOptions } from './types';

/**
 * The durable tier is loaded on demand, exactly as the hook loads it: a warm
 * that only reaches memory and the snapshot is still a warm, and the route it
 * is warming must not pull IndexedDB's code into the gesture's first chunk.
 */
function storeModule(): Promise<typeof import('./store')> {
  return import('./store');
}

const DEFAULT_SKIP_IF_FRESH_MS = 30_000;

/**
 * Fills a screen's tiers before the screen mounts (#2400).
 *
 * The chrome prefetches a destination's *route* on intent (#2174). The route is
 * a data-free shell, so the read still started after mount: a tap was two
 * sequential round trips. This is the other half — the read starts on the same
 * gesture, and the mount that follows paints it instead of asking again.
 *
 * The contract mirrors {@link useCachedRead}'s cache write, deliberately:
 *
 * - **Tiers:** memory, then the synchronous snapshot (unless `sensitive`), then
 *   IndexedDB (unless `persist` is false). The snapshot is trimmed with the
 *   surface's own `snapshotTrim`, so the warm's copy and the hook's copy are the
 *   same shape.
 * - **One request:** a warm and a mount of the same read join one request in
 *   {@link startSharedRead}; the mount consumes a hand-off stamp and does not
 *   revalidate, so the tap costs one read, not two.
 * - **Abort is not a failure:** an abandoned gesture cancels the request and
 *   writes nothing. A read that resolves after the abort is dropped.
 * - **Identity is still the partition:** the warm writes into the same
 *   `readcache__<identity>` namespace the hook reads.
 *
 * It is meant to be called from a client event handler (`pointerenter`,
 * `pointerdown`, `focus`) and nothing else. It is not a mounted hook, so it
 * never subscribes to focus, revalidation or a session change.
 */
export function prefetchRead<T>(options: PrefetchReadOptions<T>): PrefetchHandle {
  const {
    identity,
    key,
    read,
    version = 1,
    sensitive = false,
    snapshotTrim,
    persist = true,
    skipIfFreshMs = DEFAULT_SKIP_IF_FRESH_MS,
  } = options;

  const stateKey = readStateKey(identity, key, version);
  const route = snapshotRouteOf(key);

  const filled = prefetchFilledAt(stateKey);
  if (filled !== null && skipIfFreshMs > 0 && Date.now() - filled <= skipIfFreshMs) {
    return { abort: () => undefined, settled: Promise.resolve() };
  }

  const request = startSharedRead(stateKey, read);
  const epoch = getMemoryPurgeEpoch();
  let aborted = false;

  const settled = request.promise.then(
    async (answer) => {
      if (aborted || epoch !== getMemoryPurgeEpoch()) return;

      const next: CachedEntry<T> = { data: answer, updatedAt: Date.now() };

      // A mount (or another warm) may have painted a fresher answer while this
      // one was in flight. The newer stamp stays; the warm is a fill, not a
      // demotion.
      const existing = readMemoryEntry<T>(identity, key, version);
      if (existing && existing.updatedAt > next.updatedAt) return;

      writeMemoryEntry(identity, key, version, next);

      if (!sensitive) {
        writeSnapshot(identity, route, next, {
          version,
          trim: snapshotTrim
            ? (stored: CachedEntry<T>) => {
                const data = snapshotTrim(stored.data);
                return data === null ? null : { ...stored, data };
              }
            : undefined,
        });
      }

      if (persist) {
        // The warm has no first paint to protect, so it may wait for the durable
        // write: `settled` means every tier the options asked for holds the copy.
        try {
          const { writeStoreEntry } = await storeModule();
          await writeStoreEntry(identity, key, version, next, undefined, { sensitive });
        } catch {
          // A refused durable write leaves the faster tiers as the copies, which
          // is the same failure a mounted hook tolerates.
        }
      }

      if (epoch !== getMemoryPurgeEpoch()) return;
      recordPrefetch(stateKey, next.updatedAt);
      publishReadCache({ type: 'invalidate', identity, key, updatedAt: next.updatedAt });
    },
    (cause) => {
      // A warm nobody is waiting for has no surface to report to. The mount
      // that follows will read the network and own any error it finds.
      if (isAbortError(cause)) return;
    }
  );

  return {
    abort: () => {
      aborted = true;
      request.abort();
    },
    settled,
  };
}
