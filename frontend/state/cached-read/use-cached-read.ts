'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import {
  readSnapshot,
  removeSnapshot,
  useSnapshot,
  writeSnapshot,
} from '@/frontend/shared/local-store/snapshot';
import { publishReadCache, subscribeToReadCache } from './channel';
import {
  clearMemoryCache,
  clearMemoryIdentity,
  getMemoryPurgeEpoch,
  getMemoryRevision,
  readMemoryEntry,
  readMemoryEntryTier,
  removeMemoryEntry,
  subscribeToMemoryCache,
  writeMemoryEntry,
} from './memory';
import { noteCacheMiss, noteCachePaint } from '@/frontend/shared/read-cache-telemetry';
import {
  DEFAULT_MAX_AGE_MS,
  isAbortError,
  readStateKey,
  registerLiveReadKey,
  snapshotRouteOf,
  startSharedRead,
  takePrefetchHandoff,
} from './registry';
import type { CachedEntry, CachedReadOptions, CachedReadState } from './types';

/**
 * The durable tier is loaded on demand. Most surfaces paint from memory and the
 * synchronous snapshot and never need it; the ones that do (a sensitive read
 * with no snapshot, or a list that outgrows one) pay for it after the first
 * paint, not in the route's initial JavaScript.
 */
function storeModule(): Promise<typeof import('./store')> {
  return import('./store');
}

interface NetworkState<T> {
  key: string;
  entry: CachedEntry<T> | null;
  error: Error | null;
  refreshing: boolean;
}

type NetworkTransition<T> =
  | { outcome: 'start' }
  | { outcome: 'answer'; entry: CachedEntry<T> }
  | { outcome: 'failed'; error: Error }
  | { outcome: 'aborted' };

/**
 * One keyed transition for every network outcome. The record always belongs to
 * the key the request was for, so a failure or abort that settles after the key
 * changed is still recorded instead of being dropped by a mismatched compare.
 * An entry already held for that same key survives a background failure.
 */
function transitionNetwork<T>(
  previous: NetworkState<T>,
  stateKey: string,
  transition: NetworkTransition<T>
): NetworkState<T> {
  const sameKey = previous.key === stateKey;
  const entry = sameKey ? previous.entry : null;
  switch (transition.outcome) {
    case 'start':
      return { key: stateKey, entry, error: null, refreshing: true };
    case 'answer':
      return { key: stateKey, entry: transition.entry, error: null, refreshing: false };
    case 'failed':
      return { key: stateKey, entry, error: transition.error, refreshing: false };
    case 'aborted':
      return {
        key: stateKey,
        entry,
        error: sameKey ? previous.error : null,
        refreshing: false,
      };
  }
}

/** The copy a surface should paint: the newer stamp wins, whatever tier it came from. */
function newer<T>(
  left: CachedEntry<T> | null,
  right: CachedEntry<T> | null
): CachedEntry<T> | null {
  if (!left) return right;
  if (!right) return left;
  return left.updatedAt >= right.updatedAt ? left : right;
}

function freshEnough<T>(entry: CachedEntry<T> | null, maxAgeMs: number): CachedEntry<T> | null {
  if (!entry) return null;
  return maxAgeMs === Number.POSITIVE_INFINITY || Date.now() - entry.updatedAt <= maxAgeMs
    ? entry
    : null;
}

/**
 * One screen read, painted from the device and revalidated behind it.
 *
 * The contract is the whole point:
 *
 * - **A cached copy is painted immediately** — memory first, then the
 *   synchronous snapshot — and the network is asked in the background.
 * - **A skeleton is only for no copy at all.** A failed revalidation with a copy
 *   on screen keeps the copy and exposes `error`; it never blanks the page.
 * - **Three tiers, one answer.** Memory survives a route change, the snapshot
 *   survives a reload, and IndexedDB carries the full answer across boots. The
 *   newer `updatedAt` wins, so a late IndexedDB read cannot overwrite a fresher
 *   network answer.
 * - **Identity is a partition.** The key never reaches another account's data,
 *   and IndexedDB is closed by the same registry the Local Store uses when the
 *   signed-in account changes.
 *
 * `revalidateBeforePaint` is the one opt-out, for authorization truth: no cached
 * paint, the server answers first. It should be reserved for the few reads that
 * authorize a spend or a destructive action.
 */
export function useCachedRead<T>(options: CachedReadOptions<T>): CachedReadState<T> {
  const {
    identity,
    key,
    read,
    enabled = true,
    version = 1,
    maxAgeMs = DEFAULT_MAX_AGE_MS,
    staleAfterMs = 0,
    revalidateOn = ['mount'],
    revalidateBeforePaint = false,
    sensitive = false,
    snapshotTrim,
    persist = true,
  } = options;

  const stateKey = readStateKey(identity, key, version);
  const route = snapshotRouteOf(key);

  // A live route's durable copy is exempt from the idle boot prune (#2407).
  useEffect(() => {
    if (!enabled || !persist) return;
    return registerLiveReadKey(identity, key);
  }, [enabled, identity, key, persist]);

  const memoryRevision = useSyncExternalStore(subscribeToMemoryCache, getMemoryRevision, () => 0);
  const snapshot = useSnapshot<CachedEntry<T>>(identity, route, version);

  // Read the memory tier through the revision so a write from another surface
  // re-renders this one. A sensitive read never paints the shared snapshot.
  const memory = useMemo(() => {
    // The revision is not read for its value; naming it here is what makes the
    // memo re-run when another surface writes the memory tier.
    void memoryRevision;
    return readMemoryEntry<T>(identity, key, version);
  }, [identity, key, version, memoryRevision]);

  const cached = useMemo(() => {
    if (revalidateBeforePaint) return null;
    const memoryFresh = freshEnough(memory, maxAgeMs);
    const snapshotFresh = sensitive ? null : freshEnough(snapshot, maxAgeMs);
    return newer(memoryFresh, snapshotFresh);
  }, [memory, snapshot, maxAgeMs, revalidateBeforePaint, sensitive]);

  const [network, setNetwork] = useState<NetworkState<T>>(() => ({
    key: stateKey,
    entry: null,
    error: null,
    refreshing: false,
  }));

  // A late answer for another identity/key is ignored rather than painted.
  const current =
    network.key === stateKey
      ? network
      : { key: stateKey, entry: null, error: null, refreshing: false };

  const entry = newer(current.entry, cached);
  const data = entry?.data ?? null;
  const failed = current.error !== null && entry === null;
  const isLoading = enabled && entry === null && !failed;
  const status = entry !== null ? 'ready' : failed ? 'failed' : enabled ? 'loading' : 'idle';

  const readRef = useRef(read);
  readRef.current = read;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const snapshotTrimRef = useRef(snapshotTrim);
  snapshotTrimRef.current = snapshotTrim;
  const sensitiveRef = useRef(sensitive);
  sensitiveRef.current = sensitive;
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const maxAgeRef = useRef(maxAgeMs);
  maxAgeRef.current = maxAgeMs;
  const staleAfterRef = useRef(staleAfterMs);
  staleAfterRef.current = staleAfterMs;
  // The hand-off this instance has already decided about, so a development
  // double-invoked effect does not consume a warm twice (and refetch).
  const handoffRef = useRef<{ key: string; value: boolean } | null>(null);

  const writeSnapshotEntry = useCallback(
    (next: CachedEntry<T>) => {
      if (sensitiveRef.current) return;
      const trim = snapshotTrimRef.current;
      writeSnapshot(identity, route, next, {
        version,
        trim: trim
          ? (stored: CachedEntry<T>) => {
              const data = trim(stored.data);
              return data === null ? null : { ...stored, data };
            }
          : undefined,
      });
    },
    [identity, route, version]
  );

  const writeCaches = useCallback(
    (next: CachedEntry<T>) => {
      writeMemoryEntry(identity, key, version, next);
      writeSnapshotEntry(next);

      const announce = () =>
        publishReadCache({ type: 'invalidate', identity, key, updatedAt: next.updatedAt });

      if (persistRef.current) {
        // The durable tier must never hold a paint back: a write is bookkeeping,
        // and a refused one leaves the two faster tiers as the copies. The
        // sibling tab is told once the durable copy exists, so it can re-read it.
        void storeModule()
          .then(({ writeStoreEntry }) =>
            writeStoreEntry(identity, key, version, next, undefined, {
              sensitive: sensitiveRef.current,
            })
          )
          .catch(() => undefined)
          .then(announce);
      } else {
        announce();
      }
    },
    [identity, key, version, writeSnapshotEntry]
  );

  const refresh = useCallback(async () => {
    if (!enabledRef.current) return;

    const epoch = getMemoryPurgeEpoch();
    setNetwork((previous) => transitionNetwork(previous, stateKey, { outcome: 'start' }));

    try {
      // One request per read, shared with a warm of the same screen (#2400): a
      // mount that follows an intent gesture joins the warm instead of asking
      // for the same rows again.
      const request = startSharedRead(stateKey, readRef.current);
      const answer = await request.promise;
      if (epoch !== getMemoryPurgeEpoch()) return;
      const next: CachedEntry<T> = { data: answer, updatedAt: Date.now() };
      writeCaches(next);
      noteCachePaint('network', next.updatedAt);
      setNetwork((previous) =>
        transitionNetwork(previous, stateKey, { outcome: 'answer', entry: next })
      );
    } catch (cause) {
      if (epoch !== getMemoryPurgeEpoch()) return;
      if (isAbortError(cause)) {
        // Another surface cancelled the shared request (a warm whose gesture
        // was abandoned). That is not this surface's failure.
        setNetwork((previous) => transitionNetwork(previous, stateKey, { outcome: 'aborted' }));
        return;
      }
      const error = cause instanceof Error ? cause : new Error(String(cause));
      setNetwork((previous) => transitionNetwork(previous, stateKey, { outcome: 'failed', error }));
    }
  }, [stateKey, writeCaches]);

  // The boot path: upgrade the snapshot to the durable copy when it is newer,
  // then revalidate. The snapshot is already on screen, so neither step paints
  // over it with an empty frame.
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    if (persistRef.current && !revalidateBeforePaint) {
      const epoch = getMemoryPurgeEpoch();
      void storeModule()
        .then(({ readStoreEntry }) =>
          readStoreEntry<T>(identity, key, version, maxAgeRef.current, undefined, {
            sensitive: sensitiveRef.current,
          })
        )
        .then((stored) => {
          if (cancelled || epoch !== getMemoryPurgeEpoch() || !stored) return;
          const best = newer(
            readMemoryEntry<T>(identity, key, version),
            sensitiveRef.current ? null : snapshotRef.current
          );
          if (best && stored.updatedAt <= best.updatedAt) return;

          writeMemoryEntry(identity, key, version, stored);
          noteCachePaint('durable', stored.updatedAt);
          if (!sensitiveRef.current) {
            const trim = snapshotTrimRef.current;
            writeSnapshot(identity, route, stored, {
              version,
              trim: trim
                ? (entry: CachedEntry<T>) => {
                    const data = trim(entry.data);
                    return data === null ? null : { ...entry, data };
                  }
                : undefined,
            });
          }
        })
        .catch(() => undefined);
    }

    const memoryCopy = readMemoryEntry<T>(identity, key, version);
    const best = newer(memoryCopy, sensitiveRef.current ? null : snapshotRef.current);
    // The first paint's measurement (#2406): which of the two fast tiers held
    // the copy, and how old it was. The durable upgrade above reports itself.
    if (best) {
      const tier =
        best !== memoryCopy
          ? 'snapshot'
          : readMemoryEntryTier(identity, key, version) === 'bootstrap'
            ? 'bootstrap'
            : 'memory';
      noteCachePaint(tier, best.updatedAt);
    }
    // A warm that filled this read moments before the mount (#2400) already
    // asked the server. The mount paints that answer and does not ask again;
    // the stamp is consumed once, so a later mount in the same document
    // revalidates as it always did.
    const handoff =
      handoffRef.current?.key === stateKey
        ? handoffRef.current.value
        : takePrefetchHandoff(stateKey);
    handoffRef.current = { key: stateKey, value: handoff };
    const fresh =
      !revalidateBeforePaint &&
      (handoff || (best !== null && Date.now() - best.updatedAt < staleAfterRef.current));
    if (!fresh) void refresh();
    else if (best !== null) {
      // A warm or a still-fresh copy is the answer for this mount; adopt it so
      // `isFresh` is true without asking the server a second time.
      const adopted = best;
      setNetwork((previous) =>
        previous.key === stateKey && previous.entry !== null
          ? previous
          : { key: stateKey, entry: adopted, error: null, refreshing: false }
      );
    }

    return () => {
      cancelled = true;
    };
  }, [enabled, identity, key, version, route, stateKey, persist, revalidateBeforePaint, refresh]);

  // One miss per read, not one per render: a skeleton that stays on screen is
  // still a single launch with nothing to paint.
  const missedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isLoading || missedRef.current === stateKey) return;
    missedRef.current = stateKey;
    noteCacheMiss();
  }, [isLoading, stateKey]);

  const revalidateKey = revalidateOn.join(',');
  useEffect(() => {
    if (!enabled) return;
    const modes = new Set(revalidateKey.split(','));

    const onFocus = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onOnline = () => {
      void refresh();
    };

    if (modes.has('focus')) {
      document.addEventListener('visibilitychange', onFocus);
      window.addEventListener('focus', onFocus);
    }
    if (modes.has('online')) window.addEventListener('online', onOnline);

    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, revalidateKey, refresh]);

  // Another tab's write or forget reaches the shared durable tier; only a
  // message stamped newer than this tab's copy is worth a read or a repaint.
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeToReadCache((message) => {
      if (message.type === 'purge') {
        if (message.identity !== null && message.identity !== identity) return;
        if (message.identity) clearMemoryIdentity(message.identity);
        else clearMemoryCache();
        removeSnapshot(identity, route);
        if (active) setNetwork({ key: stateKey, entry: null, error: null, refreshing: false });
        return;
      }
      if (message.type !== 'invalidate') return;
      if (message.identity !== identity || message.key !== key) return;

      const localNow = () =>
        newer(
          readMemoryEntry<T>(identity, key, version),
          sensitiveRef.current ? null : snapshotRef.current
        );
      const first = localNow();
      if (first && first.updatedAt > message.updatedAt) return;

      const epoch = getMemoryPurgeEpoch();
      void (async () => {
        let stored: CachedEntry<T> | null = null;
        if (persistRef.current) {
          try {
            const { readStoreEntry } = await storeModule();
            stored = await readStoreEntry<T>(identity, key, version, maxAgeRef.current, undefined, {
              sensitive: sensitiveRef.current,
            });
          } catch {
            stored = null;
          }
        }
        if (epoch !== getMemoryPurgeEpoch()) return;

        const local = localNow();
        if (local && local.updatedAt > message.updatedAt) return;
        if (stored) {
          if (!local || stored.updatedAt > local.updatedAt) {
            writeMemoryEntry(identity, key, version, stored);
            writeSnapshotEntry(stored);
          }
          return;
        }

        if (!sensitiveRef.current) {
          const snap = readSnapshot<CachedEntry<T>>(identity, route, version);
          if (snap && (!local || snap.updatedAt > local.updatedAt)) {
            writeMemoryEntry(identity, key, version, snap);
            return;
          }
        }

        // The durable copy is gone (a forget): drop the stale tiers and re-read
        // if this surface is still visible.
        removeMemoryEntry(identity, key);
        if (!sensitiveRef.current) removeSnapshot(identity, route);
        if (!active) return;
        setNetwork((previous) =>
          previous.key === stateKey &&
          (previous.entry === null || previous.entry.updatedAt <= message.updatedAt)
            ? { key: stateKey, entry: null, error: null, refreshing: false }
            : previous
        );
        if (enabledRef.current) void refresh();
      })();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [identity, key, version, route, stateKey, refresh, writeSnapshotEntry]);

  const setData = useCallback(
    (update: T | ((previous: T) => T)) => {
      const base = newer(
        readMemoryEntry<T>(identity, key, version),
        sensitiveRef.current ? null : snapshotRef.current
      );
      if (!base) return;

      const nextData =
        typeof update === 'function' ? (update as (previous: T) => T)(base.data) : update;
      const next: CachedEntry<T> = { data: nextData, updatedAt: Date.now() };
      writeCaches(next);
      setNetwork({ key: stateKey, entry: next, error: null, refreshing: false });
    },
    [identity, key, version, stateKey, writeCaches]
  );

  const invalidate = useCallback(async () => {
    const stamp = Date.now();
    removeMemoryEntry(identity, key);
    removeSnapshot(identity, route);
    if (persistRef.current) {
      // Await the delete before the read writes a replacement; a fire-and-forget
      // delete could land after the new answer.
      try {
        const { removeStoreEntry } = await storeModule();
        await removeStoreEntry(identity, key, undefined, { sensitive: sensitiveRef.current });
      } catch {
        // The durable tier is a copy; a failed delete leaves the next read to
        // replace it.
      }
    }
    publishReadCache({ type: 'invalidate', identity, key, updatedAt: stamp });

    setNetwork({ key: stateKey, entry: null, error: null, refreshing: false });
    await refresh();
  }, [identity, key, route, stateKey, refresh]);

  return {
    data,
    updatedAt: entry?.updatedAt ?? null,
    status,
    isLoading,
    isRefreshing: current.refreshing,
    isFresh: current.entry !== null,
    failed,
    error: current.error,
    refresh,
    setData,
    invalidate,
  };
}
