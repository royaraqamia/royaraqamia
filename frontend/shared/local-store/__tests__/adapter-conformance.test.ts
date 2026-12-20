import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { acquireLocalStore, closeAllLocalStores } from '@/frontend/shared/local-store/connection';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';
import { createMemoryLocalStoreAdapter } from '@/frontend/shared/local-store/memory-adapter';
import { LocalStoreMirror } from '@/frontend/shared/local-store/mirror';
import {
  openNativeLocalStoreAdapter,
  type NativeLocalStoreBridge,
} from '@/frontend/shared/local-store/native-adapter';
import { createOutboxAccess } from '@/frontend/shared/local-store/outbox-access';
import {
  MAX_PENDING,
  OUTBOX_STORE,
  type NewOutboxEntry,
  type OutboxEntry,
} from '@/frontend/shared/local-store/outbox';
import { createRecordAccess } from '@/frontend/shared/local-store/records';

/**
 * The Local Store adapter conformance suite (#2620).
 *
 * Every backend answers the same contract: IndexedDB (the web origin), the
 * in-memory adapter (tests and a future native conformance target), and the
 * native bridge skeleton over a memory-backed fake. A new backend must pass
 * this suite before a product can depend on it.
 */

const RECORDS_STORE = 'records';
const STORES = { [RECORDS_STORE]: 'id' } as const;

const MIGRATIONS: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      db.createObjectStore(RECORDS_STORE, { keyPath: 'id' });
    },
  },
  {
    version: 2,
    migrate: (db) => {
      db.createObjectStore(OUTBOX_STORE, { keyPath: 'seq', autoIncrement: true });
    },
  },
];

interface AdapterHarness {
  adapter: LocalStoreAdapter;
  cleanup: () => Promise<void>;
}

interface AdapterCase {
  name: string;
  open: () => Promise<AdapterHarness>;
}

function memoryHarness(name = 'probe__guest'): AdapterHarness {
  return {
    adapter: createMemoryLocalStoreAdapter({ name, stores: STORES }),
    cleanup: async () => undefined,
  };
}

const ADAPTERS: readonly AdapterCase[] = [
  {
    name: 'IndexedDB',
    open: async () => {
      const factory = new IDBFactory();
      const lease = await acquireLocalStore('probe__guest', MIGRATIONS, factory);
      return {
        adapter: createIndexedDbAdapter(lease, lease.name),
        cleanup: async () => {
          lease.close();
          await closeAllLocalStores(factory);
        },
      };
    },
  },
  {
    name: 'in-memory',
    open: async () => memoryHarness(),
  },
  {
    name: 'native bridge skeleton',
    open: async () => {
      const inner = createMemoryLocalStoreAdapter({ name: 'native__guest', stores: STORES });
      const bridge: NativeLocalStoreBridge = {
        open: async () => undefined,
        close: async () => undefined,
        readAll: (request) => inner.readAll(request.store),
        getOne: (request) => inner.getOne(request.store, request.key),
        commitChanges: (request) =>
          inner.commitChanges(request.changes, request.intent, {
            replaceOutboxTypes: request.replaceOutboxTypes,
          }),
        delete: (request) => inner.delete(request.store, request.keys),
        clear: (request) => inner.clear(request.stores),
        getOutbox: (request) => inner.getOutbox(request.page),
        getOutboxEntry: (request) => inner.getOutboxEntry(request.seq),
        putOutboxEntries: (request) => inner.putOutboxEntries(request.entries),
        deleteOutboxEntries: (request) => inner.deleteOutboxEntries(request.seqs),
      };
      return {
        adapter: await openNativeLocalStoreAdapter(bridge, {
          name: 'native__guest',
          stores: STORES,
        }),
        cleanup: async () => inner.close(),
      };
    },
  },
];

function intent(overrides: Partial<NewOutboxEntry> = {}): NewOutboxEntry {
  return {
    id: 'intent-1',
    entity: 'probe',
    type: 'probe.create',
    payload: { id: 'a' },
    createdAt: 1,
    attempts: 0,
    status: 'pending',
    lastError: null,
    nextAttemptAt: 0,
    ...overrides,
  };
}

function recordsFor(adapter: LocalStoreAdapter) {
  return createRecordAccess(adapter, {
    mirror: new LocalStoreMirror(adapter.name),
    stores: STORES,
  });
}

for (const backend of ADAPTERS) {
  describe(`LocalStoreAdapter conformance: ${backend.name}`, () => {
    it('reads, writes, replaces and deletes rows by key without leaking references', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        await adapter.commitChanges([{ store: RECORDS_STORE, put: { id: 'a', body: 'one' } }]);
        expect(await adapter.getOne(RECORDS_STORE, 'a')).toEqual({ id: 'a', body: 'one' });
        expect(await adapter.readAll(RECORDS_STORE)).toEqual([{ id: 'a', body: 'one' }]);

        const row = (await adapter.getOne<{ id: string; body: string }>(RECORDS_STORE, 'a'))!;
        row.body = 'mutated';
        expect(await adapter.getOne(RECORDS_STORE, 'a')).toEqual({ id: 'a', body: 'one' });

        await adapter.commitChanges([
          { store: RECORDS_STORE, put: { id: 'a', body: 'two' } },
          { store: RECORDS_STORE, put: { id: 'b', body: 'three' } },
        ]);
        expect((await adapter.getOne<{ id: string; body: string }>(RECORDS_STORE, 'a'))?.body).toBe(
          'two'
        );
        expect(await adapter.getOne(RECORDS_STORE, 'missing')).toBeNull();

        expect(await adapter.delete(RECORDS_STORE, ['a'])).toBe(true);
        expect(await adapter.readAll(RECORDS_STORE)).toEqual([{ id: 'b', body: 'three' }]);

        expect(await adapter.clear([RECORDS_STORE])).toBe(true);
        expect(await adapter.readAll(RECORDS_STORE)).toEqual([]);
      } finally {
        await cleanup();
      }
    });

    it('commits a row, its mirror update and its Outbox intent together', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const mirror = new LocalStoreMirror(adapter.name);
        const records = createRecordAccess(adapter, { mirror, stores: STORES });
        await records.readAll(RECORDS_STORE);
        const snapshots: unknown[][] = [];
        records.subscribeWrites(() => {
          snapshots.push([...(mirror.read(RECORDS_STORE) ?? [])]);
        });

        const committed = await records.commit([[RECORDS_STORE, { id: 'a', body: 'first' }]], {
          entity: 'probe',
          type: 'probe.create',
          payload: { id: 'a' },
        });

        expect(committed).toBe(true);
        expect(snapshots).toEqual([[{ id: 'a', body: 'first' }]]);
        expect(await records.readAll(RECORDS_STORE)).toEqual([{ id: 'a', body: 'first' }]);
        expect(await adapter.getOne(RECORDS_STORE, 'a')).toEqual({ id: 'a', body: 'first' });

        const queued = await adapter.getOutbox();
        expect(queued).toHaveLength(1);
        expect(queued[0]).toMatchObject({
          seq: 1,
          entity: 'probe',
          type: 'probe.create',
          payload: { id: 'a' },
          status: 'pending',
        });
      } finally {
        await cleanup();
      }
    });

    it('updates the mirror in the same tick and drops it on delete and clear', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const mirror = new LocalStoreMirror(adapter.name);
        const records = createRecordAccess(adapter, { mirror, stores: STORES });
        await records.commit([[RECORDS_STORE, { id: 'a', body: 'old' }]]);
        await records.readAll(RECORDS_STORE);

        const seen: unknown[][] = [];
        records.subscribeWrites(() => {
          seen.push([...(mirror.read(RECORDS_STORE) ?? [])]);
        });

        await records.commitChanges([
          { store: RECORDS_STORE, delete: 'a' },
          { store: RECORDS_STORE, put: { id: 'b', body: 'keep' } },
        ]);
        expect(mirror.read(RECORDS_STORE)).toBeNull();
        expect(seen).toHaveLength(1);
        expect(await records.readAll(RECORDS_STORE)).toEqual([{ id: 'b', body: 'keep' }]);

        await records.delete(RECORDS_STORE, ['b']);
        expect(mirror.read(RECORDS_STORE)).toBeNull();
        expect(seen).toHaveLength(2);

        await records.clear([RECORDS_STORE, OUTBOX_STORE]);
        expect(mirror.read(RECORDS_STORE)).toBeNull();
        expect(seen).toHaveLength(3);
      } finally {
        await cleanup();
      }
    });

    it('refuses a write at the pending Outbox cap, leaving neither row nor intent', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const records = recordsFor(adapter);
        await records.commitChanges(
          Array.from({ length: MAX_PENDING }, (_, index) => ({
            store: OUTBOX_STORE,
            put: intent({ id: `seed-${index}`, payload: { id: `seed-${index}` } }),
          }))
        );
        expect(await adapter.getOutbox()).toHaveLength(MAX_PENDING);

        const refused = await records.commit([[RECORDS_STORE, { id: 'refused' }]], {
          entity: 'probe',
          type: 'probe.create',
          payload: { id: 'refused' },
        });

        expect(refused).toBe(false);
        expect(await adapter.getOne(RECORDS_STORE, 'refused')).toBeNull();
        expect(await adapter.getOutbox()).toHaveLength(MAX_PENDING);
      } finally {
        await cleanup();
      }
    });

    it('replaces a queued singleton intent atomically with its row', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const records = recordsFor(adapter);
        await records.commit([[RECORDS_STORE, { id: 'position', body: 'one' }]], {
          entity: 'position',
          type: 'position.set',
          payload: { ayah: 1 },
        });
        await records.commit(
          [[RECORDS_STORE, { id: 'position', body: 'two' }]],
          {
            entity: 'position',
            type: 'position.set',
            payload: { ayah: 2 },
          },
          { replaceOutboxTypes: ['position.set'] }
        );

        expect(await records.getOne(RECORDS_STORE, 'position')).toEqual({
          id: 'position',
          body: 'two',
        });
        const queued = await adapter.getOutbox();
        expect(queued).toHaveLength(1);
        expect(queued[0]?.payload).toEqual({ ayah: 2 });
      } finally {
        await cleanup();
      }
    });

    it('pages the Outbox in strict seq order and supports patch, retry and discard', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const records = recordsFor(adapter);
        await records.commitChanges([
          { store: OUTBOX_STORE, put: intent({ id: 'a', payload: { n: 1 } }) },
          { store: OUTBOX_STORE, put: intent({ id: 'b', payload: { n: 2 } }) },
          { store: OUTBOX_STORE, put: intent({ id: 'c', payload: { n: 3 } }) },
        ]);

        const all = await adapter.getOutbox();
        expect(all.map((entry) => entry.seq)).toEqual([1, 2, 3]);
        expect((await adapter.getOutbox({ after: 1, limit: 1 })).map((entry) => entry.id)).toEqual([
          'b',
        ]);
        expect((await adapter.getOutbox({ after: 3 })).map((entry) => entry.id)).toEqual([]);

        const onWrite = vi.fn();
        const outbox = createOutboxAccess(adapter, onWrite);
        await outbox.patchOutbox(1, { attempts: 2, lastError: 'boom' });
        expect((await adapter.getOutboxEntry(1))?.attempts).toBe(2);
        expect(onWrite).toHaveBeenCalledTimes(1);

        await adapter.putOutboxEntries(
          all.map((entry): OutboxEntry => ({
            ...entry,
            status: entry.seq === 1 ? 'failed' : entry.status,
          }))
        );
        await outbox.retryFailedOutbox();
        expect((await adapter.getOutboxEntry(1))?.status).toBe('pending');

        await adapter.putOutboxEntries(
          all.map((entry): OutboxEntry => ({ ...entry, status: 'dead', createdAt: 0 }))
        );
        expect(await outbox.discardDead(Number.MAX_SAFE_INTEGER)).toBe(3);
        expect(await adapter.getOutbox()).toEqual([]);

        expect(onWrite).toHaveBeenCalledTimes(3);
      } finally {
        await cleanup();
      }
    });

    it('no-ops every operation once closed', async () => {
      const { adapter, cleanup } = await backend.open();
      try {
        const records = recordsFor(adapter);
        await records.commit([[RECORDS_STORE, { id: 'a' }]]);
        const listener = vi.fn();
        records.subscribeWrites(listener);
        adapter.close();

        expect(adapter.isClosed).toBe(true);
        expect(await adapter.readAll(RECORDS_STORE)).toEqual([]);
        expect(await adapter.getOne(RECORDS_STORE, 'a')).toBeNull();
        expect(await adapter.commitChanges([{ store: RECORDS_STORE, put: { id: 'b' } }])).toBe(
          false
        );
        expect(await adapter.delete(RECORDS_STORE, ['a'])).toBe(false);
        expect(await adapter.clear([RECORDS_STORE])).toBe(false);
        expect(await adapter.getOutbox()).toEqual([]);
        expect(await adapter.getOutboxEntry(1)).toBeNull();
        expect(await adapter.putOutboxEntries([])).toBe(false);
        expect(await adapter.deleteOutboxEntries([1])).toBe(false);

        await expect(
          records.commit([[RECORDS_STORE, { id: 'c' }]], {
            entity: 'probe',
            type: 'probe.create',
            payload: {},
          })
        ).resolves.toBe(false);
        expect(listener).not.toHaveBeenCalled();
      } finally {
        await cleanup();
      }
    });
  });
}
