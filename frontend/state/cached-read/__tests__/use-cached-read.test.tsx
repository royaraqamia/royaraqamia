import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { snapshotKey } from '@/frontend/shared/local-store/snapshot';
import { clearAllReadCaches } from '@/frontend/state/cached-read/store';
import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';
import { useCachedRead } from '@/frontend/state/cached-read/use-cached-read';

const IDENTITY = userIdentity('hook-test');
const SNAPSHOT_ROUTE = snapshotKey(IDENTITY, 'read:screen');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function mount(read: () => Promise<{ value: number }>, overrides: Record<string, unknown> = {}) {
  return renderHook(() =>
    useCachedRead({
      identity: IDENTITY,
      key: 'screen',
      read,
      ...overrides,
    })
  );
}

beforeEach(() => {
  clearMemoryCache();
  resetReadRegistry();
  window.localStorage.clear();
});

afterEach(async () => {
  await clearAllReadCaches();
});

describe('useCachedRead', () => {
  it('paints the network answer and records it for the next frame', async () => {
    const read = vi.fn().mockResolvedValue({ value: 1 });
    const { result } = mount(read);

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));
    expect(result.current.failed).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(SNAPSHOT_ROUTE)).not.toBeNull();
  });

  it('paints the in-memory copy first when a route comes back', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 1 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 1 }));
    first.unmount();

    const pending = deferred<{ value: number }>();
    const second = mount(() => pending.promise);

    expect(second.result.current.data).toEqual({ value: 1 });
    expect(second.result.current.isLoading).toBe(false);
  });

  it('paints the snapshot after a fresh document', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 2 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 2 }));
    first.unmount();
    clearMemoryCache(); // a reload: the memory tier is gone, localStorage is not

    const pending = deferred<{ value: number }>();
    const second = mount(() => pending.promise);

    expect(second.result.current.data).toEqual({ value: 2 });
  });

  it('keeps a sensitive read out of the synchronous snapshot', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 3 }), { sensitive: true });
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 3 }));
    first.unmount();
    clearMemoryCache();

    const pending = deferred<{ value: number }>();
    const second = mount(() => pending.promise, { sensitive: true });

    expect(second.result.current.data).toBeNull();
    expect(window.localStorage.getItem(SNAPSHOT_ROUTE)).toBeNull();
  });

  it('waits for the server when the read authorizes an action', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 4 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 4 }));
    first.unmount();

    const pending = deferred<{ value: number }>();
    const second = mount(() => pending.promise, { revalidateBeforePaint: true });

    expect(second.result.current.data).toBeNull();
    expect(second.result.current.isLoading).toBe(true);
  });

  it('marks a device copy fresh only after this mount has a server answer', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 4 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 4 }));
    expect(first.result.current.isFresh).toBe(true);
    first.unmount();

    const pending = deferred<{ value: number }>();
    const second = mount(() => pending.promise);

    // The copy paints at once, but it is not an authorization answer yet.
    expect(second.result.current.data).toEqual({ value: 4 });
    expect(second.result.current.isFresh).toBe(false);

    await act(async () => pending.resolve({ value: 5 }));
    await waitFor(() => expect(second.result.current.data).toEqual({ value: 5 }));
    expect(second.result.current.isFresh).toBe(true);
  });

  it('keeps a cached paint unverified when the background read fails', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 6 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 6 }));
    first.unmount();

    const second = mount(() => Promise.reject(new Error('offline')));
    await waitFor(() => expect(second.result.current.error).toBeTruthy());

    expect(second.result.current.data).toEqual({ value: 6 });
    expect(second.result.current.isFresh).toBe(false);
  });

  it('keeps the cached copy when a background read fails', async () => {
    const first = mount(vi.fn().mockResolvedValue({ value: 5 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ value: 5 }));
    first.unmount();

    const second = mount(() => Promise.reject(new Error('offline')));
    await waitFor(() => expect(second.result.current.error).toBeTruthy());

    expect(second.result.current.data).toEqual({ value: 5 });
    expect(second.result.current.failed).toBe(false);
    expect(second.result.current.status).toBe('ready');
  });

  it('applies a write answer to every tier without a round trip', async () => {
    const { result } = mount(vi.fn().mockResolvedValue({ value: 6 }));
    await waitFor(() => expect(result.current.data).toEqual({ value: 6 }));

    act(() => result.current.setData((current) => ({ ...current, value: 7 })));

    expect(result.current.data).toEqual({ value: 7 });
    expect(window.localStorage.getItem(SNAPSHOT_ROUTE)).toContain('"value":7');
  });

  it('records a failed first read under the new key when the identity changes first', async () => {
    const firstIdentity = userIdentity('hook-test-a');
    const secondIdentity = userIdentity('hook-test-b');
    const first = deferred<{ value: number }>();
    const second = deferred<{ value: number }>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { result, rerender } = renderHook(
      ({ identity }: { identity: typeof firstIdentity }) =>
        useCachedRead({ identity, key: 'screen', read }),
      { initialProps: { identity: firstIdentity } }
    );

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    rerender({ identity: secondIdentity });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));

    second.reject(new Error('offline'));

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('offline');
  });

  it('reads nothing while it is disabled, then reads when it opens', async () => {
    const read = vi.fn().mockResolvedValue({ value: 8 });
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useCachedRead({ identity: IDENTITY, key: 'screen', read, enabled }),
      { initialProps: { enabled: false } }
    );

    expect(result.current.isLoading).toBe(false);
    expect(result.current.status).toBe('idle');
    expect(read).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.data).toEqual({ value: 8 }));
    expect(read).toHaveBeenCalledTimes(1);
  });
});
