import 'fake-indexeddb/auto';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { resetCacheTelemetry, readCacheTelemetry } from '@/frontend/shared/read-cache-telemetry';
import {
  BOOT_PAYLOAD_MAX_BYTES,
  BOOT_PAYLOAD_MAX_ENTRIES,
  BOOT_PAYLOAD_SCHEMA,
  parseBootPayload,
  primeBootPayload,
  seedBootPayload,
} from '@/frontend/state/cached-read/boot-payload';
import {
  clearMemoryCache,
  clearMemoryIdentity,
  readMemoryEntry,
  readMemoryEntryTier,
} from '@/frontend/state/cached-read/memory';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';
import { useCachedRead } from '@/frontend/state/cached-read/use-cached-read';

const IDENTITY = userIdentity('boot-payload-test');
const KEY = 'account:memory';
const BUNDLED_ORIGIN = 'https://localhost';

function entry(key = KEY, data = '{"facts":["a"]}', updatedAt = 100) {
  return { key, version: 1, data, updatedAt };
}

function payload(extra: Record<string, unknown> = {}, entries = [entry()]) {
  return {
    schema: BOOT_PAYLOAD_SCHEMA,
    identity: IDENTITY,
    generatedAt: 200,
    entries,
    ...extra,
  };
}

class BootBridge {
  calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  boot = payload();

  call = (id: string, method: string, raw: string) => {
    const body = JSON.parse(raw) as Record<string, unknown>;
    this.calls.push({ method, payload: body });
    let result: unknown;
    if (method === 'bootPayload') {
      result = { ok: true, payload: this.boot };
    } else if (method === 'store') {
      result = { ok: true, stored: true };
    } else if (method === 'read') {
      result = { ok: true, entry: null };
    } else {
      result = { ok: true };
    }
    const callback = (globalThis as { __royaReadCacheCallback?: (id: string, raw: string) => void })
      .__royaReadCacheCallback;
    callback?.(id, JSON.stringify(result));
  };
}

beforeEach(() => {
  clearMemoryCache();
  resetReadRegistry();
  resetCacheTelemetry();
  window.localStorage.clear();
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'RoyShellReadCache');
  Reflect.deleteProperty(globalThis, '__royaReadCacheCallback');
  Reflect.deleteProperty(globalThis, '__royaReadCacheBoot');
  vi.unstubAllGlobals();
});

describe('the native cold-start payload', () => {
  it('validates schema, identity, entry shapes and the bounds', () => {
    expect(parseBootPayload(payload())?.entries).toHaveLength(1);
    expect(parseBootPayload(payload({ schema: 2 }))).toBeNull();
    expect(parseBootPayload(payload({ identity: 'someone' }))).toBeNull();
    expect(parseBootPayload(payload({ entries: 'nope' }))).toBeNull();
    expect(
      parseBootPayload(
        payload(
          {},
          Array.from({ length: BOOT_PAYLOAD_MAX_ENTRIES + 1 }, (_, i) => entry(`k${i}`))
        )
      )
    ).toBeNull();
    expect(
      parseBootPayload(payload({}, [entry(KEY, 'x'.repeat(BOOT_PAYLOAD_MAX_BYTES + 1))]))
    ).toBeNull();
    expect(parseBootPayload(payload({}, [entry(KEY, 'not json')]))).not.toBeNull();
    expect(parseBootPayload('{not json')).toBeNull();
  });

  it('seeds only a matching identity and drops invalid JSON rows', () => {
    const applied = seedBootPayload(IDENTITY, {
      schema: 1,
      identity: IDENTITY,
      generatedAt: 200,
      entries: [entry(KEY, '{"ok":true}'), entry('broken', '{not json')],
    });

    expect(applied).toBe(1);
    expect(readMemoryEntry(IDENTITY, KEY, 1)).toEqual({
      data: { ok: true },
      updatedAt: 100,
      version: 1,
    });
    expect(readMemoryEntryTier(IDENTITY, KEY, 1)).toBe('bootstrap');
    expect(readMemoryEntry(IDENTITY, 'broken', 1)).toBeNull();
    expect(
      seedBootPayload(userIdentity('other'), {
        schema: 1,
        identity: IDENTITY,
        generatedAt: 200,
        entries: [entry()],
      })
    ).toBe(0);
  });

  it('asks the native bridge once before paint and returns null on the web', async () => {
    vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
    const bridge = new BootBridge();
    (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;

    await expect(primeBootPayload(IDENTITY)).resolves.toBe(1);
    expect(bridge.calls).toEqual([{ method: 'bootPayload', payload: { identity: IDENTITY } }]);
    expect(readMemoryEntryTier(IDENTITY, KEY, 1)).toBe('bootstrap');

    clearMemoryCache();
    vi.stubGlobal('location', { origin: 'https://royaraqamia.com' });
    expect(primeBootPayload(IDENTITY)).toBeNull();
  });

  it('paints a saved sensitive row without a skeleton or plaintext storage', async () => {
    const recent = Date.now() - 5_000;
    seedBootPayload(
      IDENTITY,
      parseBootPayload(payload({}, [entry(KEY, '{"facts":["a"]}', recent)]))!
    );
    const pending = new Promise<{ facts: string[] }>(() => undefined);

    const { result } = renderHook(() =>
      useCachedRead({
        identity: IDENTITY,
        key: KEY,
        read: () => pending,
        sensitive: true,
      })
    );

    expect(result.current.data).toEqual({ facts: ['a'] });
    expect(result.current.status).toBe('ready');
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isFresh).toBe(false);
    expect(window.localStorage.length).toBe(0);
    expect(readCacheTelemetry().last?.tier).toBe('bootstrap');
  });

  it('keeps the cached row when the offline revalidation fails', async () => {
    const recent = Date.now() - 5_000;
    seedBootPayload(
      IDENTITY,
      parseBootPayload(payload({}, [entry(KEY, '{"facts":["a"]}', recent)]))!
    );
    const read = vi.fn().mockRejectedValue(new Error('offline'));

    const { result } = renderHook(() =>
      useCachedRead({ identity: IDENTITY, key: KEY, read, sensitive: true })
    );

    await vi.waitFor(() => expect(result.current.error?.message).toBe('offline'));
    expect(result.current.data).toEqual({ facts: ['a'] });
    expect(result.current.updatedAt).toBe(recent);
    expect(result.current.status).toBe('ready');
    expect(result.current.failed).toBe(false);
  });

  it('never paints a boot row when authorization must come from the server', () => {
    seedBootPayload(
      IDENTITY,
      parseBootPayload(payload({}, [entry(KEY, '{"facts":["a"]}', Date.now() - 1_000)]))!
    );
    const pending = new Promise<{ facts: string[] }>(() => undefined);

    const { result } = renderHook(() =>
      useCachedRead({
        identity: IDENTITY,
        key: KEY,
        read: () => pending,
        sensitive: true,
        revalidateBeforePaint: true,
      })
    );

    expect(result.current.data).toBeNull();
    expect(result.current.isLoading).toBe(true);
  });

  it('is invalidated with the identity memory partition on sign-out', () => {
    seedBootPayload(IDENTITY, parseBootPayload(payload())!);
    clearMemoryIdentity(IDENTITY);
    expect(readMemoryEntry(IDENTITY, KEY, 1)).toBeNull();
  });
});
