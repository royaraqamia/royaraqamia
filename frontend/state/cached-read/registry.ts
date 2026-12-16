import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * One request per read, shared by every surface that asks for it.
 *
 * A warm (#2400) and the hook it is warming for are two callers of the same
 * read. Without a shared registry they are two network requests — the tap that
 * follows an intent gesture would paint the warm's answer and then mount and
 * fetch the same rows again, which is worse than never warming. The registry is
 * keyed by the same `(identity, key, version)` the cache uses, so "the same
 * read" means exactly what "the same cache entry" means.
 *
 * It also remembers when a warm filled a tier. The mounted hook consumes that
 * stamp once, inside {@link PREFETCH_HANDOFF_MS}, and skips its mount
 * revalidation: the prefetched answer *is* the network answer the mount would
 * have asked for.
 */

/** The copy a read paints is older than this only when the caller says so. */
export const DEFAULT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** The synchronous snapshot's route is prefixed, so a read cannot collide with a list. */
export const SNAPSHOT_PREFIX = 'read:';

/**
 * How long a warm's answer satisfies the mount that follows it. A gesture that
 * never became a tap (a pointer crossing the bar) leaves a stamp nobody
 * consumes; after this window the mount asks the server as it always did.
 */
export const PREFETCH_HANDOFF_MS = 8_000;

export function readStateKey(identity: LocalIdentity, key: string, version: number): string {
  return `${identity}\u0000${key}\u0000${version}`;
}

export function snapshotRouteOf(key: string): string {
  return `${SNAPSHOT_PREFIX}${key}`;
}

interface SharedRequest {
  promise: Promise<unknown>;
  controller: AbortController;
}

const requests = new Map<string, SharedRequest>();
const prefetchedAt = new Map<string, number>();
const liveKeys = new Map<LocalIdentity, Set<string>>();

/**
 * Marks one durable key as on screen, so the idle boot prune leaves it alone
 * (#2407). Returns the release to run when the surface unmounts.
 */
export function registerLiveReadKey(identity: LocalIdentity, key: string): () => void {
  let keys = liveKeys.get(identity);
  if (!keys) {
    keys = new Set<string>();
    liveKeys.set(identity, keys);
  }
  keys.add(key);

  return () => {
    const current = liveKeys.get(identity);
    if (!current) return;
    current.delete(key);
    if (current.size === 0) liveKeys.delete(identity);
  };
}

/** The durable keys currently on screen for one identity. */
export function listLiveReadKeys(identity: LocalIdentity): string[] {
  return [...(liveKeys.get(identity) ?? [])];
}

/**
 * Starts the read for `stateKey`, or joins the one already in flight.
 *
 * The returned `abort` only cancels a request this call started. A joiner has
 * no right to cancel another surface's read, so its abort is a no-op.
 */
export function startSharedRead<T>(
  stateKey: string,
  read: (signal?: AbortSignal) => Promise<T>
): { promise: Promise<T>; abort: () => void } {
  const existing = requests.get(stateKey) as SharedRequest | undefined;
  if (existing) {
    return { promise: existing.promise as Promise<T>, abort: () => undefined };
  }

  const controller = new AbortController();
  const promise = (async () => {
    try {
      return await read(controller.signal);
    } finally {
      // A rejected or aborted read must not pin the key: the next caller
      // starts cleanly rather than joining a corpse.
      const current = requests.get(stateKey);
      if (current?.controller === controller) requests.delete(stateKey);
    }
  })();

  requests.set(stateKey, { promise: promise as Promise<unknown>, controller });
  return { promise, abort: () => controller.abort() };
}

/** Public only so tests can prove two warms share one request. */
export function isReadInFlight(stateKey: string): boolean {
  return requests.has(stateKey);
}

/** Records that a warm filled this read's tiers. */
export function recordPrefetch(stateKey: string, at: number = Date.now()): void {
  prefetchedAt.set(stateKey, at);
}

/** When a warm last filled this read, or `null` if it never did. */
export function prefetchFilledAt(stateKey: string): number | null {
  return prefetchedAt.get(stateKey) ?? null;
}

/**
 * Consumes the hand-off a warm left. True once, and only while the answer is
 * young enough to be the mount's own read; a later mount asks the server.
 */
export function takePrefetchHandoff(stateKey: string, at: number = Date.now()): boolean {
  const filled = prefetchedAt.get(stateKey);
  if (filled === undefined) return false;
  prefetchedAt.delete(stateKey);
  return at - filled <= PREFETCH_HANDOFF_MS;
}

/** Clears the in-flight map and every warm stamp. Tests use it between cases. */
export function resetReadRegistry(): void {
  requests.clear();
  prefetchedAt.clear();
  liveKeys.clear();
}

/** A read that was aborted is not a failure: nothing is painted and no error is stored. */
export function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException
    ? cause.name === 'AbortError'
    : (cause as { name?: unknown } | null)?.name === 'AbortError';
}

/** What a warm hands back: a way to cancel it, and a promise that never rejects. */
export interface PrefetchHandle {
  /** Abort the request when this call started it; a no-op when it joined one. */
  abort: () => void;
  /** Settles when the warm finishes, fails or is aborted. Never rejects. */
  settled: Promise<void>;
}
