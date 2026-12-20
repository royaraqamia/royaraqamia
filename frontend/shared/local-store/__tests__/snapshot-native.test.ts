import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMemoryLocalStoreAdapter } from '@/frontend/shared/local-store/memory-adapter';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { localStoreName, userIdentity } from '@/frontend/shared/local-store/identity';
import {
  clearAllSnapshots,
  clearSnapshots,
  readPublicSnapshot,
  readSnapshot,
  removeSnapshot,
  writePublicSnapshot,
  writeSnapshot,
} from '@/frontend/shared/local-store/snapshot';
import { hydrateNativeSnapshots } from '@/frontend/shared/local-store/snapshot-boot';

const IDENTITY = userIdentity('native-snapshot-test');
const COLD_IDENTITY = userIdentity('native-snapshot-cold');
const BUNDLED_ORIGIN = 'https://localhost';

interface Call {
  method: string;
  payload: Record<string, unknown>;
}

class SnapshotBridge {
  calls: Call[] = [];
  partitions = new Map<string, LocalStoreAdapter>();

  private respond(id: string, result: unknown) {
    const callback = (
      globalThis as { __royaLocalStoreCallback?: (id: string, raw: string) => void }
    ).__royaLocalStoreCallback;
    callback?.(id, JSON.stringify(result));
  }

  call = (id: string, method: string, raw: string) => {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    this.calls.push({ method, payload });
    const name = typeof payload.name === 'string' ? payload.name : '';
    if (method === 'open') {
      if (!this.partitions.has(name)) {
        const stores =
          typeof payload.stores === 'object' && payload.stores !== null
            ? (payload.stores as Record<string, string>)
            : {};
        this.partitions.set(name, createMemoryLocalStoreAdapter({ name, stores }));
      }
      this.respond(id, { ok: true });
      return;
    }
    const adapter = this.partitions.get(name);
    if (!adapter) {
      this.respond(id, { ok: false, reason: 'unknown' });
      return;
    }
    void (async () => {
      if (method === 'readAll') {
        this.respond(id, { ok: true, rows: await adapter.readAll(String(payload.store)) });
      } else if (method === 'commitChanges') {
        this.respond(id, {
          ok: true,
          committed: await adapter.commitChanges(payload.changes as never, payload.intent as never),
        });
      } else if (method === 'delete') {
        this.respond(id, {
          ok: true,
          deleted: await adapter.delete(String(payload.store), payload.keys as never),
        });
      } else if (method === 'close') {
        adapter.close();
        this.respond(id, { ok: true });
      } else {
        this.respond(id, { ok: false, reason: 'unknown_method' });
      }
    })();
  };
}

function installBridge(bridge: SnapshotBridge) {
  (globalThis as { RoyShellLocalStore?: unknown }).RoyShellLocalStore = bridge;
}

beforeEach(() => {
  clearAllSnapshots();
  window.localStorage.clear();
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
});

afterEach(() => {
  clearAllSnapshots();
  Reflect.deleteProperty(globalThis, 'RoyShellLocalStore');
  Reflect.deleteProperty(globalThis, '__royaLocalStoreCallback');
  vi.unstubAllGlobals();
});

describe('the native Local Store snapshot tier', () => {
  it('keeps identity snapshots in the unified encrypted store without plaintext localStorage', async () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);

    expect(writeSnapshot(IDENTITY, 'notes', { notes: [{ id: 'n1' }] })).toBe(true);

    expect(window.localStorage.length).toBe(0);
    const first = readSnapshot(IDENTITY, 'notes');
    expect(first).toEqual({ notes: [{ id: 'n1' }] });
    expect(readSnapshot(IDENTITY, 'notes')).toBe(first);

    await vi.waitFor(async () => {
      const partition = bridge.partitions.get(localStoreName('snapshots', IDENTITY));
      expect(partition).toBeDefined();
      expect(await partition!.readAll('snapshots')).toHaveLength(1);
    });
    const partition = bridge.partitions.get(localStoreName('snapshots', IDENTITY))!;
    expect(await partition.readAll('snapshots')).toEqual([
      expect.objectContaining({
        v: 1,
        route: 'notes',
        data: { notes: [{ id: 'n1' }] },
      }),
    ]);
    expect(bridge.calls.some((call) => call.method === 'commitChanges')).toBe(true);
  });

  it('hydrates the synchronous snapshot from the unified store before paint', async () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    const name = localStoreName('snapshots', COLD_IDENTITY);
    const partition = createMemoryLocalStoreAdapter({
      name,
      stores: { snapshots: 'route' },
    });
    await partition.commitChanges([
      {
        store: 'snapshots',
        put: { v: 1, route: 'notes', data: { notes: [{ id: 'cold' }] }, updatedAt: 100 },
      },
    ]);
    bridge.partitions.set(name, partition);

    await expect(hydrateNativeSnapshots(COLD_IDENTITY)).resolves.toBe(1);
    expect(readSnapshot(COLD_IDENTITY, 'notes')).toEqual({ notes: [{ id: 'cold' }] });
    expect(window.localStorage.length).toBe(0);
  });

  it('keeps the public scope on localStorage and leaves it across sign-out', async () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    writePublicSnapshot('/news', { stories: ['digest'] });
    writeSnapshot(IDENTITY, 'habitflow', { habits: ['a'] });

    expect(readPublicSnapshot('/news')).toEqual({ stories: ['digest'] });
    expect(window.localStorage.length).toBeGreaterThan(0);
    await vi.waitFor(() =>
      expect(bridge.calls.some((call) => call.method === 'commitChanges')).toBe(true)
    );

    clearSnapshots();

    expect(readPublicSnapshot('/news')).toEqual({ stories: ['digest'] });
    expect(readSnapshot(IDENTITY, 'habitflow')).toBeNull();
    await vi.waitFor(() =>
      expect(
        bridge.calls.some(
          (call) =>
            call.method === 'commitChanges' &&
            JSON.stringify(call.payload.changes).includes('"delete"')
        )
      ).toBe(true)
    );
  });

  it('removes a route snapshot from memory and the unified store', async () => {
    const bridge = new SnapshotBridge();
    installBridge(bridge);
    writeSnapshot(IDENTITY, 'spendtrack', { rows: [1] });
    expect(readSnapshot(IDENTITY, 'spendtrack')).toEqual({ rows: [1] });

    removeSnapshot(IDENTITY, 'spendtrack');

    expect(readSnapshot(IDENTITY, 'spendtrack')).toBeNull();
    await vi.waitFor(() =>
      expect(
        bridge.calls.some(
          (call) =>
            call.method === 'commitChanges' &&
            JSON.stringify(call.payload.changes).includes('"delete":"spendtrack"')
        )
      ).toBe(true)
    );
  });
});
