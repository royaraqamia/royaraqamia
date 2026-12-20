import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { acquireLocalStore, closeAllLocalStores } from '@/frontend/shared/local-store/connection';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';
import { createMemoryLocalStoreAdapter } from '@/frontend/shared/local-store/memory-adapter';
import {
  LOCAL_STORE_META_STORE,
  migrateLocalStoreToAdapter,
} from '@/frontend/shared/local-store/migrate-adapter';
import { OUTBOX_STORE, type OutboxEntry } from '@/frontend/shared/local-store/outbox';

const NOTES_MIGRATIONS: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      db.createObjectStore('notes', { keyPath: 'clientId' });
    },
  },
  {
    version: 2,
    migrate: (db) => {
      db.createObjectStore(OUTBOX_STORE, { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('meta', { keyPath: 'key' });
    },
  },
];

const STORES = { notes: 'clientId' };

function intent(seq: number, id: string) {
  return {
    id,
    entity: 'note',
    type: 'note.create',
    payload: { clientId: id, body: 'x' },
    createdAt: seq,
    attempts: 0,
    status: 'pending',
    lastError: null,
    nextAttemptAt: 0,
  };
}

async function seededSource(factory: IDBFactory): Promise<{
  adapter: LocalStoreAdapter;
  close: () => Promise<void>;
}> {
  const lease = await acquireLocalStore('notes__guest', NOTES_MIGRATIONS, factory);
  const adapter = createIndexedDbAdapter(lease, lease.name);
  await adapter.commitChanges([
    { store: 'notes', put: { clientId: 'a', id: 'a', body: 'first', updatedAt: '1' } },
    { store: 'notes', put: { clientId: 'b', id: 'b', body: 'second', updatedAt: '2' } },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await adapter.putOutboxEntries([
    { ...intent(1, 'intent-1'), seq: 1 } as OutboxEntry,
    { ...intent(2, 'intent-2'), seq: 2 } as OutboxEntry,
  ]);
  return {
    adapter,
    close: async () => {
      lease.close();
      await closeAllLocalStores(factory);
    },
  };
}

describe('migrateLocalStoreToAdapter', () => {
  it('copies records, meta and Outbox with original seqs, writes a marker and clears the source', async () => {
    const factory = new IDBFactory();
    const source = await seededSource(factory);
    const target = createMemoryLocalStoreAdapter({ name: 'notes__guest', stores: STORES });
    try {
      const result = await migrateLocalStoreToAdapter({
        product: 'notes',
        version: 2,
        recordStores: ['notes', 'meta'],
        source: source.adapter,
        target,
      });

      expect(result).toEqual({ migrated: true, records: 3, outbox: 2 });
      expect(await target.readAll('notes')).toEqual([
        { clientId: 'a', id: 'a', body: 'first', updatedAt: '1' },
        { clientId: 'b', id: 'b', body: 'second', updatedAt: '2' },
      ]);
      expect(await target.getOne('meta', 'syncCursor')).toEqual({
        key: 'syncCursor',
        value: 'cursor-1',
      });
      expect((await target.getOutbox()).map((entry) => entry.seq)).toEqual([1, 2]);
      expect(
        await target.getOne<{ version: number }>(LOCAL_STORE_META_STORE, 'migration:notes')
      ).toMatchObject({ version: 2, records: 3, outbox: 2 });
      expect(await source.adapter.readAll('notes')).toEqual([]);
      expect(await source.adapter.getOutbox()).toEqual([]);

      // A second open sees the marker and does no work.
      const again = await migrateLocalStoreToAdapter({
        product: 'notes',
        version: 2,
        recordStores: ['notes', 'meta'],
        source: null,
        target,
      });
      expect(again.migrated).toBe(false);
    } finally {
      await source.close();
    }
  });

  it('resumes after an interruption without duplicating rows or losing the source', async () => {
    const factory = new IDBFactory();
    const source = await seededSource(factory);
    const inner = createMemoryLocalStoreAdapter({ name: 'notes__guest', stores: STORES });
    let calls = 0;
    const flaky: LocalStoreAdapter = {
      ...inner,
      get isClosed() {
        return inner.isClosed;
      },
      async commitChanges(changes, entry, options) {
        calls += 1;
        if (calls === 2) throw new Error('process killed');
        return inner.commitChanges(changes, entry, options);
      },
    };

    try {
      await expect(
        migrateLocalStoreToAdapter({
          product: 'notes',
          version: 2,
          recordStores: ['notes', 'meta'],
          source: source.adapter,
          target: flaky,
        })
      ).rejects.toThrow('process killed');

      // The source is intact and no marker landed.
      expect(await source.adapter.readAll('notes')).toHaveLength(2);
      expect(await inner.getOne(LOCAL_STORE_META_STORE, 'migration:notes')).toBeNull();

      const resumed = await migrateLocalStoreToAdapter({
        product: 'notes',
        version: 2,
        recordStores: ['notes', 'meta'],
        source: source.adapter,
        target: inner,
      });
      expect(resumed.migrated).toBe(true);
      expect(await inner.readAll('notes')).toHaveLength(2);
      expect((await inner.getOutbox()).map((entry) => entry.seq)).toEqual([1, 2]);
      expect(await source.adapter.readAll('notes')).toEqual([]);
    } finally {
      await source.close();
    }
  });

  it('keeps the source when no source database exists and only records the marker', async () => {
    const target = createMemoryLocalStoreAdapter({ name: 'notes__guest', stores: STORES });
    const result = await migrateLocalStoreToAdapter({
      product: 'notes',
      version: 2,
      recordStores: ['notes', 'meta'],
      source: null,
      target,
    });
    expect(result).toEqual({ migrated: true, records: 0, outbox: 0 });
    expect(await target.getOutbox()).toEqual([]);
  });
});
