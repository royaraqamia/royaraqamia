import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { snapshotKey } from '@/frontend/shared/local-store/snapshot';
import { resetReadCacheChannelForTests } from '@/frontend/state/cached-read/channel';
import {
  clearMemoryCache,
  readMemoryEntry,
  writeMemoryEntry,
} from '@/frontend/state/cached-read/memory';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';
import {
  clearAllReadCaches,
  removeStoreEntry,
  writeStoreEntry,
} from '@/frontend/state/cached-read/store';
import { useCachedRead } from '@/frontend/state/cached-read/use-cached-read';

const IDENTITY = userIdentity('cross-tab-test');
const KEY = 'screen';
const ROUTE = snapshotKey(IDENTITY, 'read:screen');

/** A sibling-tab endpoint on the same named channel the hook listens to. */
class FakeBroadcastChannel {
  static endpoints = new Map<string, Set<FakeBroadcastChannel>>();
  static instances: FakeBroadcastChannel[] = [];

  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;

  constructor(readonly name: string) {
    const group = FakeBroadcastChannel.endpoints.get(name) ?? new Set();
    group.add(this);
    FakeBroadcastChannel.endpoints.set(name, group);
    FakeBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown) {
    if (this.closed) throw new DOMException('BroadcastChannel is closed', 'InvalidStateError');
    for (const endpoint of FakeBroadcastChannel.endpoints.get(this.name) ?? []) {
      if (endpoint === this || endpoint.closed) continue;
      endpoint.onmessage?.({ data } as MessageEvent);
    }
  }

  close() {
    this.closed = true;
    FakeBroadcastChannel.endpoints.get(this.name)?.delete(this);
  }
}

const RealBroadcastChannel = globalThis.BroadcastChannel;
const BASE = 1_800_000_000_000;
let now = BASE;

beforeEach(() => {
  now = BASE;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    FakeBroadcastChannel as unknown as typeof BroadcastChannel;
  clearMemoryCache();
  resetReadRegistry();
  window.localStorage.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    RealBroadcastChannel;
  FakeBroadcastChannel.instances = [];
  FakeBroadcastChannel.endpoints.clear();
  await clearAllReadCaches();
});

function sibling(): FakeBroadcastChannel {
  return new FakeBroadcastChannel('royaraqamia:read-cache');
}

function invalidation(key: string, updatedAt: number) {
  return {
    type: 'invalidate' as const,
    identity: IDENTITY,
    key,
    updatedAt,
  };
}

describe('cross-tab read-cache invalidation', () => {
  it('updates the other tab’s memory and snapshot after a sibling write', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = renderHook(() => useCachedRead({ identity: IDENTITY, key: KEY, read }));
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));

    now = BASE + 1_000;
    await writeStoreEntry(IDENTITY, KEY, 1, { data: { value: 2 }, updatedAt: now });
    act(() => {
      sibling().postMessage(invalidation(KEY, now));
    });

    await waitFor(() => expect(result.current.data).toEqual({ value: 2 }));
    expect(readMemoryEntry(IDENTITY, KEY, 1)?.data).toEqual({ value: 2 });
    expect(window.localStorage.getItem(ROUTE)).toContain('"value":2');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('drops a forgotten read and refetches it in the other tab', async () => {
    const read = vi
      .fn<() => Promise<{ value: number }>>()
      .mockResolvedValueOnce({ value: 1 })
      .mockResolvedValue({ value: 3 });
    const { result } = renderHook(() => useCachedRead({ identity: IDENTITY, key: KEY, read }));
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));

    now = BASE + 1_000;
    await removeStoreEntry(IDENTITY, KEY);
    window.localStorage.removeItem(ROUTE);
    act(() => {
      sibling().postMessage(invalidation(KEY, now));
    });

    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.data).toEqual({ value: 3 }));
  });

  it('updates a sensitive read in memory without writing a cleartext snapshot', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, sensitive: true })
    );
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));
    expect(window.localStorage.getItem(ROUTE)).toBeNull();

    now = BASE + 1_000;
    await writeStoreEntry(IDENTITY, KEY, 1, { data: { value: 2 }, updatedAt: now });
    act(() => {
      sibling().postMessage(invalidation(KEY, now));
    });

    await waitFor(() => expect(result.current.data).toEqual({ value: 2 }));
    expect(readMemoryEntry(IDENTITY, KEY, 1)?.data).toEqual({ value: 2 });
    expect(window.localStorage.getItem(ROUTE)).toBeNull();
  });

  it('emits an invalidation from setData without a snapshot for a sensitive read', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, sensitive: true })
    );
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));

    const outbound: unknown[] = [];
    const other = sibling();
    other.onmessage = (event) => outbound.push(event.data);

    await act(async () => {
      result.current.setData({ value: 9 });
      await Promise.resolve();
    });

    await waitFor(() => expect(outbound).toHaveLength(1));
    expect(outbound[0]).toMatchObject({ type: 'invalidate', identity: IDENTITY, key: KEY });
    expect(window.localStorage.getItem(ROUTE)).toBeNull();
  });

  it('drops the account’s cached rows when a sibling signs out', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, sensitive: true })
    );
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));

    act(() => {
      sibling().postMessage({ type: 'purge', identity: IDENTITY });
    });

    await waitFor(() => expect(result.current.data).toBeNull());
    expect(readMemoryEntry(IDENTITY, KEY, 1)).toBeNull();
    expect(window.localStorage.getItem(ROUTE)).toBeNull();
  });

  it('announces a forget from invalidate before the replacement read', async () => {
    const read = vi
      .fn<() => Promise<{ value: number }>>()
      .mockResolvedValueOnce({ value: 1 })
      .mockResolvedValue({ value: 2 });
    const { result } = renderHook(() => useCachedRead({ identity: IDENTITY, key: KEY, read }));
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));

    const outbound: Array<{ type: string; updatedAt?: number }> = [];
    const other = sibling();
    other.onmessage = (event) => outbound.push(event.data as { type: string; updatedAt?: number });
    now = BASE + 1_000;

    await act(async () => {
      await result.current.invalidate();
    });

    expect(outbound.some((message) => message.type === 'invalidate')).toBe(true);
    expect(outbound.some((message) => message.updatedAt === BASE + 1_000)).toBe(true);
    expect(result.current.data).toEqual({ value: 2 });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('ignores a stale invalidation for another key or identity', async () => {
    writeMemoryEntry(IDENTITY, KEY, 1, { data: { value: 5 }, updatedAt: BASE });
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, staleAfterMs: 10_000 })
    );
    await waitFor(() => expect(result.current.data).toEqual({ value: 5 }));

    act(() => {
      const other = sibling();
      other.postMessage(invalidation('another-screen', BASE + 1_000));
      other.postMessage({
        ...invalidation(KEY, BASE + 1_000),
        identity: userIdentity('other'),
      });
      other.postMessage(invalidation(KEY, BASE - 1_000));
    });

    await Promise.resolve();
    expect(result.current.data).toEqual({ value: 5 });
    expect(read).not.toHaveBeenCalled();
  });
});
