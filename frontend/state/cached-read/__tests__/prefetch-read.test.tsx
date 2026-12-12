import 'fake-indexeddb/auto';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { snapshotKey } from '@/frontend/shared/local-store/snapshot';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { clearMemoryCache, readMemoryEntry } from '@/frontend/state/cached-read/memory';
import { prefetchRead } from '@/frontend/state/cached-read/prefetch';
import {
  isReadInFlight,
  readStateKey,
  resetReadRegistry,
} from '@/frontend/state/cached-read/registry';
import { clearAllReadCaches, readStoreEntry } from '@/frontend/state/cached-read/store';
import { useCachedRead } from '@/frontend/state/cached-read/use-cached-read';

const IDENTITY = userIdentity('prefetch-test');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  clearMemoryCache();
  resetReadRegistry();
  window.localStorage.clear();
});

afterEach(async () => {
  await clearAllReadCaches();
});

describe('prefetchRead', () => {
  it('fills the memory, snapshot and durable tiers without a hook', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });

    await prefetchRead({ identity: IDENTITY, key: 'screen', read }).settled;

    expect(read).toHaveBeenCalledTimes(1);
    expect(readMemoryEntry(IDENTITY, 'screen', 1)?.data).toEqual({ value: 1 });
    expect(window.localStorage.getItem(snapshotKey(IDENTITY, 'read:screen'))).toContain(
      '"value":1'
    );
    expect((await readStoreEntry(IDENTITY, 'screen', 1, Number.POSITIVE_INFINITY))?.data).toEqual({
      value: 1,
    });
  });

  it('paints the warm copy on the next mount instead of fetching it again', async () => {
    const read = vi.fn().mockResolvedValue({ value: 2 });

    await prefetchRead({ identity: IDENTITY, key: 'screen', read }).settled;

    const { result } = renderHook(() => useCachedRead({ identity: IDENTITY, key: 'screen', read }));

    expect(result.current.data).toEqual({ value: 2 });
    expect(result.current.isLoading).toBe(false);
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('joins a warm that is still in flight instead of starting a second read', async () => {
    const pending = deferred<{ value: number }>();
    const read = vi.fn(() => pending.promise);

    const warm = prefetchRead({ identity: IDENTITY, key: 'screen', read });
    expect(isReadInFlight(readStateKey(IDENTITY, 'screen', 1))).toBe(true);

    const { result } = renderHook(() => useCachedRead({ identity: IDENTITY, key: 'screen', read }));

    pending.resolve({ value: 3 });

    await waitFor(() => expect(result.current.data).toEqual({ value: 3 }));
    await warm.settled;
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shares one request between two gestures for the same read', async () => {
    const pending = deferred<{ value: number }>();
    const read = vi.fn(() => pending.promise);

    const first = prefetchRead({ identity: IDENTITY, key: 'screen', read, skipIfFreshMs: 0 });
    const second = prefetchRead({ identity: IDENTITY, key: 'screen', read, skipIfFreshMs: 0 });

    expect(read).toHaveBeenCalledTimes(1);
    pending.resolve({ value: 4 });
    await Promise.all([first.settled, second.settled]);
  });

  it('never stamps a copy outside the identity that asked for it', async () => {
    await prefetchRead({
      identity: userIdentity('someone-else'),
      key: 'screen',
      read: vi.fn().mockResolvedValue({ value: 5 }),
    }).settled;

    expect(readMemoryEntry(IDENTITY, 'screen', 1)).toBeNull();
  });

  it('aborts an abandoned gesture and writes no copy', async () => {
    let signalSeen: AbortSignal | undefined;
    const read = vi.fn((signal?: AbortSignal) => {
      signalSeen = signal;
      return new Promise<{ value: number }>((_resolve, reject) => {
        signal?.addEventListener('abort', () =>
          reject(new DOMException('The read was aborted', 'AbortError'))
        );
      });
    });

    const warm = prefetchRead({ identity: IDENTITY, key: 'screen', read });
    await waitFor(() => expect(signalSeen).toBeDefined());

    warm.abort();
    await warm.settled;

    expect(signalSeen?.aborted).toBe(true);
    expect(readMemoryEntry(IDENTITY, 'screen', 1)).toBeNull();
    expect(isReadInFlight(readStateKey(IDENTITY, 'screen', 1))).toBe(false);
  });
});
