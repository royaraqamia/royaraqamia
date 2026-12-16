import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * One screen read, cached where the first frame can reach it.
 *
 * `updatedAt` is the read's own stamp, not the cache's: it is what lets a later
 * tier or a revalidation decide which copy is newer without trusting the order
 * the renders happened in.
 */
export interface CachedEntry<T> {
  data: T;
  updatedAt: number;
}

/** Where a cached read stands for the surface that asked. */
export type CachedReadStatus = 'idle' | 'loading' | 'ready' | 'failed';

export interface CachedReadState<T> {
  /** The freshest copy the device holds, or the network's answer; null only when neither exists. */
  data: T | null;
  updatedAt: number | null;
  status: CachedReadStatus;
  /** Nothing to paint and a read is on its way. The one case a page may draw a skeleton. */
  isLoading: boolean;
  /** A copy is on screen and a read is behind it. Draw a subtle indicator, never a skeleton. */
  isRefreshing: boolean;
  /**
   * A server answer has settled for this mount (or a fresh warm handed one
   * over). A painted device copy stays false until the revalidation answers, so
   * an action that needs authorization truth can stay disabled while its values
   * are still the last known copy (ADR-0268).
   */
  isFresh: boolean;
  /** The read failed and there is nothing on the device to paint. */
  failed: boolean;
  /** The reason the last read failed, even when a cached copy still paints. */
  error: Error | null;
  /** Read again now. Resolves when the answer (or its failure) did. */
  refresh: () => Promise<void>;
  /** Apply a write's answer to the cached copy without a round trip. */
  setData: (update: T | ((current: T) => T)) => void;
  /** Forget every copy and read again. */
  invalidate: () => Promise<void>;
}

/** How often a surface asks the server again while it is on screen. */
export type CachedReadRevalidateOn = 'mount' | 'focus' | 'online';

export interface CachedReadOptions<T> {
  /** The Local Store partition this read belongs to. */
  identity: LocalIdentity;
  /** Stable, non-PII identifier. It names one read, never one member. */
  key: string;
  /**
   * The read itself. Its identity must be stable; its answer is cached. The
   * signal is optional: a warm passes one so a gesture abandoned before the tap
   * can cancel the request (#2400), while an existing reader that needs no
   * cancellation keeps its own signature.
   */
  read: (signal?: AbortSignal) => Promise<T>;
  /** False for a visitor or while the session is still resolving. */
  enabled?: boolean;
  /** Bump when the stored shape changes meaning. Defaults to 1. */
  version?: number;
  /** How old a copy may be before it is not painted. Defaults to 30 days. */
  maxAgeMs?: number;
  /**
   * Do not revalidate a copy younger than this when the surface mounts. Zero
   * (the default) always asks the server; a list that the member may have
   * paginated past its first page uses it so a quick return cannot shrink the
   * pages they loaded.
   */
  staleAfterMs?: number;
  /** Revalidate on mount by default; a feed adds focus and online. */
  revalidateOn?: readonly CachedReadRevalidateOn[];
  /**
   * Never paint a cached copy — for authorization truth only. The page waits for
   * the server and draws its skeleton; use it sparingly.
   */
  revalidateBeforePaint?: boolean;
  /**
   * Keep this read out of the synchronous `localStorage` tier. Personal lists
   * that belong in an account's own partition use it; the IndexedDB tier still
   * persists them for the next boot, just not in the shared, cleartext snapshot
   * every surface can read synchronously.
   */
  sensitive?: boolean;
  /** Shrinks the copy the synchronous tier stores. The IndexedDB tier keeps the full answer. */
  snapshotTrim?: (data: T) => T | null;
  /** Store the full answer in IndexedDB. Defaults to true. */
  persist?: boolean;
}

/**
 * A warm: one read filled into the tiers before the surface that will paint it
 * mounts (#2400).
 *
 * It takes the same partition, key, version and tier options as
 * {@link CachedReadOptions}, because the copy it writes must be the copy the
 * hook paints — same snapshot trim, same `sensitive` rule, same durable tier.
 * The hook's lifecycle options (`enabled`, `revalidateOn`, `staleAfterMs`…)
 * belong to the mounted surface; a warm runs once, from a gesture.
 */
export type PrefetchReadOptions<T> = Pick<
  CachedReadOptions<T>,
  'identity' | 'key' | 'read' | 'version' | 'sensitive' | 'snapshotTrim' | 'persist'
> & {
  /**
   * Do not warm a copy filled less than this long ago. A second hover over the
   * same tab should not repeat a request the first one already made. Defaults
   * to 30 seconds.
   */
  skipIfFreshMs?: number;
};
