import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { snapshotKey } from '@/frontend/shared/local-store/snapshot';
import { clearMemoryCache, readMemoryEntry } from '@/frontend/state/cached-read/memory';
import { prefetchRead } from '@/frontend/state/cached-read/prefetch';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';
import {
  clearAllReadCaches,
  clearStoreEntries,
  pruneStoreEntries,
  readDurableUsage,
  readStoreEntry,
  removeStoreEntry,
  writeStoreEntry,
} from '@/frontend/state/cached-read/store';
import { useCachedRead } from '@/frontend/state/cached-read/use-cached-read';

/**
 * #2584: the bundled sensitive tier selection. A bridge-capable shell at
 * `https://localhost` sends `sensitive: true` reads and writes only to the
 * native bridge, never to IndexedDB or localStorage. The web, non-sensitive
 * reads and an older bundled shell keep the IndexedDB path, and a bridge that
 * refuses a seal drops the write instead of falling back to plaintext.
 */

const IDENTITY = userIdentity('native-tier-test');
const KEY = 'account:memory';
const WEB_ORIGIN = 'https://royaraqamia.com';
const BUNDLED_ORIGIN = 'https://localhost';

interface Call {
  id: string;
  method: string;
  payload: Record<string, unknown>;
}

interface NativeRow {
  data: string;
  updatedAt: number;
  version: number;
}

class FakeReadCacheBridge {
  calls: Call[] = [];
  store = new Map<string, NativeRow>();
  refuseSeal = false;
  purge = {
    status: 'pending',
    attempts: 0,
    error: null as string | null,
    completedAt: null as number | null,
  };

  private callback(id: string, result: unknown) {
    const fn = (globalThis as { __royaReadCacheCallback?: (id: string, raw: string) => void })
      .__royaReadCacheCallback;
    fn?.(id, JSON.stringify(result));
  }

  private key(payload: Record<string, unknown>): string {
    return `${String(payload.identity)}\u0000${String(payload.key)}\u0000${String(payload.version)}`;
  }

  call = (id: string, method: string, payloadRaw: string) => {
    const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
    this.calls.push({ id, method, payload });
    let result: unknown;
    if (method === 'read') {
      const row = this.store.get(this.key(payload));
      const maxAge = payload.maxAgeMs as number | null;
      const expired =
        row !== undefined && maxAge !== null && maxAge >= 0 && Date.now() - row.updatedAt > maxAge;
      if (row && !expired && row.version === payload.version) {
        result = { ok: true, entry: { data: row.data, updatedAt: row.updatedAt } };
      } else {
        result = { ok: true, entry: null };
      }
    } else if (method === 'store') {
      if (this.refuseSeal) {
        result = { ok: true, stored: false, reason: 'refused' };
      } else if (String(payload.data).length > 256 * 1024) {
        result = { ok: true, stored: false, reason: 'too_large' };
      } else {
        this.store.set(this.key(payload), {
          data: String(payload.data),
          updatedAt: Number(payload.updatedAt),
          version: Number(payload.version),
        });
        result = { ok: true, stored: true };
      }
    } else if (method === 'remove') {
      const prefix = `${String(payload.identity)}\u0000${String(payload.key)}\u0000`;
      for (const key of [...this.store.keys()]) {
        if (key.startsWith(prefix)) this.store.delete(key);
      }
      result = { ok: true };
    } else if (method === 'clearIdentity') {
      for (const key of [...this.store.keys()]) {
        if (key.startsWith(`${String(payload.identity)}\u0000`)) this.store.delete(key);
      }
      result = { ok: true };
    } else if (method === 'clearAll') {
      this.store.clear();
      result = { ok: true };
    } else if (method === 'prune') {
      let dropped = 0;
      const keep = new Set((payload.keep as string[] | undefined) ?? []);
      for (const [key, row] of [...this.store.entries()]) {
        if (!key.startsWith(`${String(payload.identity)}\u0000`)) continue;
        const name = key.split('\u0000')[1] ?? '';
        if (
          Number(payload.maxAgeMs) >= 0 &&
          Number(payload.now) - row.updatedAt > Number(payload.maxAgeMs) &&
          !keep.has(name) &&
          !name.startsWith('assistant:')
        ) {
          this.store.delete(key);
          dropped += 1;
        }
      }
      result = { ok: true, dropped };
    } else if (method === 'usage') {
      const rows = [...this.store.entries()].filter(([key]) =>
        key.startsWith(`${String(payload.identity)}\u0000`)
      );
      result = {
        ok: true,
        count: rows.length,
        bytes: rows.reduce((sum, [, row]) => sum + new TextEncoder().encode(row.data).length, 0),
      };
    } else if (method === 'recordPurge') {
      this.purge = {
        status: payload.ok === true ? 'done' : 'failed',
        attempts: this.purge.attempts + 1,
        error: payload.ok === true ? null : String(payload.error ?? 'failed'),
        completedAt: payload.ok === true ? Date.now() : this.purge.completedAt,
      };
      result = { ok: true, state: { ...this.purge } };
    } else {
      result = { ok: false, reason: 'unknown_method' };
    }
    this.callback(id, result);
  };

  purgeStatus = () => JSON.stringify(this.purge);
}

function installBridge(bridge: FakeReadCacheBridge) {
  (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;
  return bridge;
}

function bundled() {
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
}

function web() {
  vi.stubGlobal('location', { origin: WEB_ORIGIN });
}

async function databaseNames(factory: IDBFactory): Promise<string[]> {
  return (await factory.databases()).map((row) => row.name ?? '');
}

beforeEach(() => {
  clearMemoryCache();
  resetReadRegistry();
  window.localStorage.clear();
});

afterEach(async () => {
  Reflect.deleteProperty(globalThis, 'RoyShellReadCache');
  Reflect.deleteProperty(globalThis, '__royaReadCacheCallback');
  vi.unstubAllGlobals();
  await clearAllReadCaches();
});

describe('the bundled sensitive durable tier', () => {
  it('stores and reads a sensitive entry through the bridge, never IndexedDB', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();

    const written = await writeStoreEntry(
      IDENTITY,
      KEY,
      1,
      { data: { facts: ['secret'] }, updatedAt: 123 },
      factory,
      { sensitive: true }
    );

    expect(written).toBe(true);
    expect(bridge.calls.map((call) => call.method)).toEqual(['store']);
    expect(await databaseNames(factory)).not.toContain(`readcache__${IDENTITY}`);

    await expect(
      readStoreEntry(IDENTITY, KEY, 1, Number.POSITIVE_INFINITY, factory, { sensitive: true })
    ).resolves.toEqual({ data: { facts: ['secret'] }, updatedAt: 123 });
    expect(bridge.calls.map((call) => call.method)).toEqual(['store', 'read']);
  });

  it('never writes a plaintext copy when the Keystore refuses the seal', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    bridge.refuseSeal = true;
    const factory = new IDBFactory();

    await expect(
      writeStoreEntry(IDENTITY, KEY, 1, { data: 'secret', updatedAt: 1 }, factory, {
        sensitive: true,
      })
    ).resolves.toBe(false);

    expect(await databaseNames(factory)).toEqual([]);
    await expect(
      readStoreEntry(IDENTITY, KEY, 1, Number.POSITIVE_INFINITY, factory, { sensitive: true })
    ).resolves.toBeNull();
    await expect(
      readStoreEntry(IDENTITY, KEY, 1, Number.POSITIVE_INFINITY, factory)
    ).resolves.toBeNull();
  });

  it('keeps a non-sensitive bundled read on IndexedDB even with the bridge present', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();

    await writeStoreEntry(IDENTITY, 'screen', 1, { data: 'public', updatedAt: 1 }, factory);

    expect(bridge.calls).toEqual([]);
    expect(await databaseNames(factory)).toContain(`readcache__${IDENTITY}`);
    await expect(
      readStoreEntry(IDENTITY, 'screen', 1, Number.POSITIVE_INFINITY, factory)
    ).resolves.toEqual({ data: 'public', updatedAt: 1 });
  });

  it('keeps the web target on IndexedDB even if a bridge-like global exists', async () => {
    web();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();

    await writeStoreEntry(IDENTITY, KEY, 1, { data: 'web', updatedAt: 1 }, factory, {
      sensitive: true,
    });

    expect(bridge.calls).toEqual([]);
    expect(await databaseNames(factory)).toContain(`readcache__${IDENTITY}`);
  });

  it('uses the web path in an older shell that hosts the bundle without the bridge', async () => {
    bundled();
    const factory = new IDBFactory();

    await writeStoreEntry(IDENTITY, KEY, 1, { data: 'legacy', updatedAt: 1 }, factory, {
      sensitive: true,
    });

    expect(await databaseNames(factory)).toContain(`readcache__${IDENTITY}`);
    await expect(
      readStoreEntry(IDENTITY, KEY, 1, Number.POSITIVE_INFINITY, factory, { sensitive: true })
    ).resolves.toEqual({ data: 'legacy', updatedAt: 1 });
  });

  it('routes remove, prune, usage and clear through the same bridge adapter', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();

    await writeStoreEntry(IDENTITY, KEY, 1, { data: 'a', updatedAt: 950 }, factory, {
      sensitive: true,
    });
    expect(bridge.calls.map((call) => call.method)).toContain('store');
    await writeStoreEntry(IDENTITY, 'stale', 1, { data: 'old', updatedAt: 1 }, factory, {
      sensitive: true,
    });
    await writeStoreEntry(
      userIdentity('someone-else'),
      KEY,
      1,
      { data: 'other', updatedAt: 1 },
      factory,
      {
        sensitive: true,
      }
    );

    await expect(readDurableUsage(IDENTITY, factory)).resolves.toEqual({ count: 2, bytes: 8 });

    await expect(pruneStoreEntries(IDENTITY, { maxAgeMs: 100, now: 1_000 }, factory)).resolves.toBe(
      1
    );

    await removeStoreEntry(IDENTITY, KEY, factory, { sensitive: true });
    expect(
      await readStoreEntry(IDENTITY, KEY, 1, Infinity, factory, { sensitive: true })
    ).toBeNull();
    expect(
      await readStoreEntry(userIdentity('someone-else'), KEY, 1, Infinity, factory, {
        sensitive: true,
      })
    ).toEqual({ data: 'other', updatedAt: 1 });

    await clearStoreEntries(IDENTITY, factory, { sensitive: true });
    await expect(readDurableUsage(IDENTITY, factory)).resolves.toEqual({ count: 0, bytes: 0 });
    expect(
      await readStoreEntry(userIdentity('someone-else'), KEY, 1, Infinity, factory, {
        sensitive: true,
      })
    ).not.toBeNull();

    await clearAllReadCaches(factory);
    await expect(readDurableUsage(userIdentity('someone-else'), factory)).resolves.toEqual({
      count: 0,
      bytes: 0,
    });
  });

  it('paints a bundled sensitive hook read from memory and bridge, never localStorage or IndexedDB', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();
    const read = vi.fn().mockResolvedValue({ facts: ['a'] });

    const first = renderHook(() =>
      useCachedRead({
        identity: IDENTITY,
        key: KEY,
        read,
        sensitive: true,
      })
    );
    await waitFor(() => expect(first.result.current.data).toEqual({ facts: ['a'] }));
    await waitFor(() => expect(bridge.store.size).toBe(1));

    expect(window.localStorage.getItem(snapshotKey(IDENTITY, `read:${KEY}`))).toBeNull();
    expect(await databaseNames(factory)).not.toContain(`readcache__${IDENTITY}`);

    first.unmount();
    clearMemoryCache();

    const pending = new Promise<{ facts: string[] }>(() => undefined);
    const second = renderHook(() =>
      useCachedRead({
        identity: IDENTITY,
        key: KEY,
        read: () => pending,
        sensitive: true,
      })
    );
    await waitFor(() => expect(second.result.current.data).toEqual({ facts: ['a'] }));
    expect(window.localStorage.getItem(snapshotKey(IDENTITY, `read:${KEY}`))).toBeNull();
  });

  it('routes a bundled sensitive prefetch through the bridge without a snapshot or IndexedDB row', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const factory = new IDBFactory();

    await prefetchRead({
      identity: IDENTITY,
      key: KEY,
      sensitive: true,
      read: vi.fn().mockResolvedValue({ facts: ['warm'] }),
    }).settled;

    expect(readMemoryEntry(IDENTITY, KEY, 1)?.data).toEqual({ facts: ['warm'] });
    expect(window.localStorage.getItem(snapshotKey(IDENTITY, `read:${KEY}`))).toBeNull();
    expect(await databaseNames(factory)).not.toContain(`readcache__${IDENTITY}`);
    expect(bridge.calls.map((call) => call.method)).toEqual(['store']);
    expect(await readStoreEntry(IDENTITY, KEY, 1, Infinity, factory, { sensitive: true })).toEqual({
      data: { facts: ['warm'] },
      updatedAt: expect.any(Number),
    });
  });

  it('removes a sensitive entry through the bridge on invalidate', async () => {
    bundled();
    const bridge = installBridge(new FakeReadCacheBridge());
    const read = vi
      .fn<() => Promise<{ value: number }>>()
      .mockResolvedValueOnce({ value: 1 })
      .mockResolvedValue({ value: 2 });
    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, sensitive: true })
    );
    await waitFor(() => expect(result.current.data).toEqual({ value: 1 }));
    await waitFor(() => expect(bridge.store.size).toBe(1));

    await act(async () => {
      await result.current.invalidate();
    });

    expect(bridge.calls.map((call) => call.method)).toContain('remove');
    expect(bridge.store.size).toBe(1);
    expect(result.current.data).toEqual({ value: 2 });
  });
});
