import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  legacyReadCachePurgeNeeded,
  parseReadCachePurgeState,
  runLegacyReadCachePurge,
} from '@/frontend/state/cached-read/legacy-purge';

/**
 * #2584: the one-time purge of the bundle WebView's plaintext `readcache__*`
 * databases. It runs once, records its state in the shell, retries after a
 * failure and never deletes anything on the web or in an older shell without
 * the bridge.
 */

interface Call {
  method: string;
  payload: Record<string, unknown>;
}

function fakeBridge(options: { failRecord?: boolean } = {}) {
  const calls: Call[] = [];
  let state = {
    status: 'pending',
    attempts: 0,
    error: null as string | null,
    completedAt: null as number | null,
  };
  const bridge = {
    calls,
    get state() {
      return state;
    },
    purgeStatus: () => JSON.stringify(state),
    call: (id: string, method: string, payloadRaw: string) => {
      const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
      calls.push({ method, payload });
      let result: unknown;
      if (method === 'clearAll') result = { ok: true };
      else if (method === 'recordPurge') {
        if (options.failRecord) result = { ok: false, reason: 'failed' };
        else {
          state = {
            status: payload.ok === true ? 'done' : 'failed',
            attempts: state.attempts + 1,
            error: payload.ok === true ? null : String(payload.error ?? 'failed'),
            completedAt: payload.ok === true ? 1_900_000 : state.completedAt,
          };
          result = { ok: true, state };
        }
      } else result = { ok: false, reason: 'unknown_method' };
      (
        globalThis as { __royaReadCacheCallback?: (id: string, raw: string) => void }
      ).__royaReadCacheCallback?.(id, JSON.stringify(result));
    },
  };
  return bridge;
}

function seed(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('entries', { keyPath: 'key' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('entries', 'readwrite');
      tx.objectStore('entries').put({ key: 'k', data: 'plaintext' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

async function names(factory: IDBFactory): Promise<string[]> {
  return (await factory.databases()).map((row) => row.name ?? '');
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'RoyShellReadCache');
  Reflect.deleteProperty(globalThis, '__royaReadCacheCallback');
  vi.unstubAllGlobals();
});

describe('the one-time legacy read-cache purge', () => {
  it('deletes every readcache__ database once and records done in the shell', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const bridge = fakeBridge();
    (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;
    const factory = new IDBFactory();
    await seed(factory, 'readcache__guest');
    await seed(factory, 'readcache__user:u1');
    await seed(factory, 'habitflow__guest');

    expect(legacyReadCachePurgeNeeded()).toBe(true);
    const result = await runLegacyReadCachePurge({ factory });

    expect(result.status).toBe('done');
    expect(result.attempts).toBe(1);
    expect(await names(factory)).toEqual(['habitflow__guest']);
    expect(bridge.calls.map((call) => call.method)).toEqual(['clearAll', 'recordPurge']);
    expect(bridge.state.status).toBe('done');

    expect(legacyReadCachePurgeNeeded()).toBe(false);
    const again = await runLegacyReadCachePurge({ factory });
    expect(again.status).toBe('done');
    expect(bridge.calls).toHaveLength(2);
  });

  it('retries after a partial failure and keeps the failure visible', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const bridge = fakeBridge();
    (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;
    const factory = new IDBFactory();
    await seed(factory, 'readcache__guest');

    const blockedFactory = Object.create(factory) as IDBFactory;
    let blocked = true;
    Object.defineProperty(blockedFactory, 'deleteDatabase', {
      value: (name: string) => {
        if (blocked && name.startsWith('readcache__')) {
          blocked = false;
          const request = {
            onsuccess: null as null | (() => void),
            onerror: null as null | (() => void),
            onblocked: null as null | (() => void),
          };
          queueMicrotask(() => request.onblocked?.());
          return request as unknown as IDBOpenDBRequest;
        }
        return factory.deleteDatabase(name);
      },
    });

    const failed = await runLegacyReadCachePurge({ factory: blockedFactory });
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('open');
    expect(failed.attempts).toBe(1);
    expect(legacyReadCachePurgeNeeded()).toBe(true);
    expect(bridge.state.status).toBe('failed');

    const retried = await runLegacyReadCachePurge({ factory });
    expect(retried.status).toBe('done');
    expect(retried.attempts).toBe(2);
    expect(await names(factory)).toEqual([]);
  });

  it('fails visibly when the engine cannot enumerate its databases', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const bridge = fakeBridge();
    const factory = Object.create(new IDBFactory()) as IDBFactory;
    Object.defineProperty(factory, 'databases', { value: undefined });

    const result = await runLegacyReadCachePurge({ bridge, isBundled: true, factory });

    expect(result.status).toBe('failed');
    expect(result.error).toContain('databases');
    expect(legacyReadCachePurgeNeeded()).toBe(false);
  });

  it('does nothing on the web or in an older shell without the bridge', async () => {
    vi.stubGlobal('location', { origin: 'https://royaraqamia.com' });
    const factory = new IDBFactory();
    await seed(factory, 'readcache__guest');
    expect(legacyReadCachePurgeNeeded()).toBe(false);
    expect((await runLegacyReadCachePurge({ factory })).status).toBe('pending');
    expect(await names(factory)).toEqual(['readcache__guest']);

    vi.stubGlobal('location', { origin: 'https://localhost' });
    expect(legacyReadCachePurgeNeeded()).toBe(false);
    expect((await runLegacyReadCachePurge({ factory })).status).toBe('pending');
    expect(await names(factory)).toEqual(['readcache__guest']);
  });
});

describe('parseReadCachePurgeState', () => {
  it('reads a persisted state and treats corruption as pending', () => {
    expect(
      parseReadCachePurgeState(
        JSON.stringify({ status: 'failed', attempts: 2, error: 'blocked', completedAt: null })
      )
    ).toEqual({ status: 'failed', attempts: 2, error: 'blocked', completedAt: null });
    expect(parseReadCachePurgeState(null)).toEqual({
      status: 'pending',
      attempts: 0,
      error: null,
      completedAt: null,
    });
    expect(parseReadCachePurgeState('{not json').status).toBe('pending');
  });
});
