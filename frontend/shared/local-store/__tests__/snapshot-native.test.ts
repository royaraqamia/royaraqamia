import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import {
  clearAllSnapshots,
  clearSnapshots,
  readPublicSnapshot,
  readSnapshot,
  removeSnapshot,
  writePublicSnapshot,
  writeSnapshot,
} from '@/frontend/shared/local-store/snapshot';
import { BOOT_PAYLOAD_SCHEMA, seedBootPayload } from '@/frontend/state/cached-read/boot-payload';

const IDENTITY = userIdentity('native-snapshot-test');
const BUNDLED_ORIGIN = 'https://localhost';

interface Call {
  method: string;
  payload: Record<string, unknown>;
}

class SnapshotBridge {
  calls: Call[] = [];
  rows = new Map<string, string>();

  private rowKey(payload: Record<string, unknown>): string {
    return `${String(payload.identity)}\u0000${String(payload.key)}`;
  }

  call = (id: string, method: string, raw: string) => {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    this.calls.push({ method, payload });
    let result: unknown;
    if (method === 'store') {
      this.rows.set(this.rowKey(payload), String(payload.data));
      result = { ok: true, stored: true };
    } else if (method === 'remove') {
      this.rows.delete(this.rowKey(payload));
      result = { ok: true };
    } else {
      result = { ok: true };
    }
    const callback = (globalThis as { __royaReadCacheCallback?: (id: string, raw: string) => void })
      .__royaReadCacheCallback;
    callback?.(id, JSON.stringify(result));
  };
}

function installBridge(bridge: SnapshotBridge) {
  (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;
}

beforeEach(() => {
  clearAllSnapshots();
  window.localStorage.clear();
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
});

afterEach(() => {
  clearAllSnapshots();
  Reflect.deleteProperty(globalThis, 'RoyShellReadCache');
  Reflect.deleteProperty(globalThis, '__royaReadCacheCallback');
  vi.unstubAllGlobals();
});

describe('the native Local Store snapshot tier', () => {
  it('keeps identity snapshots in the sealed bridge without plaintext localStorage', () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);

    expect(writeSnapshot(IDENTITY, 'notes', { notes: [{ id: 'n1' }] })).toBe(true);

    expect(window.localStorage.length).toBe(0);
    expect(bridge.calls).toHaveLength(1);
    expect(bridge.calls[0]?.method).toBe('store');
    expect(bridge.calls[0]?.payload).toMatchObject({
      identity: IDENTITY,
      key: 'ls-snapshot:notes',
      version: 1,
    });
    const envelope = JSON.parse(String(bridge.calls[0]?.payload.data));
    expect(envelope).toEqual({ v: 1, route: 'notes', data: { notes: [{ id: 'n1' }] } });

    const first = readSnapshot(IDENTITY, 'notes');
    expect(first).toEqual({ notes: [{ id: 'n1' }] });
    expect(readSnapshot(IDENTITY, 'notes')).toBe(first);
  });

  it('seeds the synchronous snapshot from the verified cold-start boot payload', () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    const applied = seedBootPayload(IDENTITY, {
      schema: BOOT_PAYLOAD_SCHEMA,
      identity: IDENTITY,
      generatedAt: 200,
      entries: [
        {
          key: 'ls-snapshot:notes',
          version: 1,
          data: JSON.stringify({ v: 1, route: 'notes', data: { notes: [{ id: 'cold' }] } }),
          updatedAt: 100,
        },
      ],
    });

    expect(applied).toBe(1);
    expect(readSnapshot(IDENTITY, 'notes')).toEqual({ notes: [{ id: 'cold' }] });
    expect(window.localStorage.length).toBe(0);
  });

  it('ignores a boot snapshot whose route does not match its key', () => {
    installBridge(new SnapshotBridge());
    seedBootPayload(IDENTITY, {
      schema: BOOT_PAYLOAD_SCHEMA,
      identity: IDENTITY,
      generatedAt: 200,
      entries: [
        {
          key: 'ls-snapshot:notes',
          version: 1,
          data: JSON.stringify({ v: 1, route: 'chats', data: { threads: [] } }),
          updatedAt: 100,
        },
      ],
    });

    expect(readSnapshot(IDENTITY, 'notes')).toBeNull();
  });

  it('keeps the public scope on localStorage and leaves it across sign-out', () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    writePublicSnapshot('/news', { stories: ['digest'] });
    writeSnapshot(IDENTITY, 'habitflow', { habits: ['a'] });

    expect(bridge.calls.map((call) => call.payload.key)).toEqual(['ls-snapshot:habitflow']);
    expect(readPublicSnapshot('/news')).toEqual({ stories: ['digest'] });
    expect(window.localStorage.length).toBeGreaterThan(0);

    clearSnapshots();

    expect(readPublicSnapshot('/news')).toEqual({ stories: ['digest'] });
    expect(readSnapshot(IDENTITY, 'habitflow')).toBeNull();
    expect(bridge.calls.map((call) => call.method)).toContain('remove');
  });

  it('removes a route snapshot from memory and the sealed bridge', () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    writeSnapshot(IDENTITY, 'spendtrack', { rows: [1] });
    expect(readSnapshot(IDENTITY, 'spendtrack')).toEqual({ rows: [1] });

    removeSnapshot(IDENTITY, 'spendtrack');

    expect(readSnapshot(IDENTITY, 'spendtrack')).toBeNull();
    expect(bridge.calls.at(-1)).toMatchObject({
      method: 'remove',
      payload: { identity: IDENTITY, key: 'ls-snapshot:spendtrack' },
    });
  });
});
