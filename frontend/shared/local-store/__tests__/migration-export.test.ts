import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  GUEST_IDENTITY,
  localStoreName,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  DeviceEnumerationUnavailableError,
  DeviceMigrationTooLargeError,
  exportIdentityData,
} from '@/frontend/shared/local-store/migration-export';

/**
 * #2514: the page reads the old origin's IndexedDB. What it must never do is
 * upload a mirrored store, read a binary one, or create a database that was not
 * there — each of those is a leak, a surprise upload, or a lie the next check
 * would believe.
 */

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const USER_ID = '11111111-2222-4333-8444-555555555555';

/** Creates a database with one object store per name and writes the rows given. */
function seed(
  factory: IDBFactory,
  name: string,
  stores: string[],
  rows: Record<string, unknown[]> = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      for (const store of stores) request.result.createObjectStore(store, { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(stores, 'readwrite');
      for (const [store, records] of Object.entries(rows)) {
        for (const record of records) transaction.objectStore(store).put(record);
      }
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

describe('exportIdentityData', () => {
  it('carries a guest whole, skipping an empty store and a binary one', async () => {
    const factory = new IDBFactory();
    const name = localStoreName('chats', GUEST_IDENTITY);
    await seed(factory, name, ['messages', 'media', 'empty'], {
      messages: [{ id: 'm1', body: 'مرحبًا' }],
      media: [{ id: 'a1', bytes: 'x' }],
    });

    const result = await exportIdentityData({
      identity: GUEST_IDENTITY,
      migrationId: MIGRATION_ID,
      factory,
    });

    expect(result.empty).toBe(false);
    expect(result.payload.databases.map((database) => database.name)).toEqual([name]);
    expect(result.payload.databases[0]?.stores.map((store) => store.name)).toEqual(['messages']);
    expect(result.records).toBe(1);
    expect(result.bytes).toBeGreaterThan(0);
  });

  it('carries only the outbox of a mirrored product, and the drafts of the local one', async () => {
    const factory = new IDBFactory();
    const identity = userIdentity(USER_ID);
    const habitflow = localStoreName('habitflow', identity);
    const drafts = localStoreName('drafts', identity);
    await seed(factory, habitflow, ['habits', 'outbox', 'meta'], {
      habits: [{ id: 'h1', name: 'قراءة' }],
      outbox: [{ id: 'o1', type: 'habit.create' }],
      meta: [{ id: 'cursor', value: 3 }],
    });
    await seed(factory, drafts, ['drafts'], {
      drafts: [{ id: 'chat:c1', body: 'نصف جملة' }],
    });

    const result = await exportIdentityData({
      identity,
      migrationId: MIGRATION_ID,
      factory,
    });

    const byName = new Map(result.payload.databases.map((database) => [database.name, database]));
    expect(byName.get(habitflow)?.stores.map((store) => store.name)).toEqual(['outbox']);
    expect(byName.get(drafts)?.stores.map((store) => store.name)).toEqual(['drafts']);
    expect(result.payload.databases).toHaveLength(2);
  });

  it('finds nothing on a fresh install', async () => {
    const result = await exportIdentityData({
      identity: GUEST_IDENTITY,
      migrationId: MIGRATION_ID,
      factory: new IDBFactory(),
    });

    expect(result.empty).toBe(true);
    expect(result.payload.databases).toEqual([]);
  });

  it('refuses a payload over its ceiling before anything is uploaded', async () => {
    const factory = new IDBFactory();
    await seed(factory, localStoreName('habitflow', GUEST_IDENTITY), ['habits'], {
      habits: [{ id: 'h1', name: 'قراءة مطوَّلة' }],
    });

    await expect(
      exportIdentityData({
        identity: GUEST_IDENTITY,
        migrationId: MIGRATION_ID,
        factory,
        maxBytes: 40,
      })
    ).rejects.toBeInstanceOf(DeviceMigrationTooLargeError);
  });

  it('fails loudly when the engine cannot enumerate its databases', async () => {
    const factory = new IDBFactory();
    // An engine without `databases()` must not fall back to guessing names:
    // opening a missing database creates it, which is the bug this avoids.
    const withoutEnumeration = Object.create(factory) as IDBFactory;
    Object.defineProperty(withoutEnumeration, 'databases', { value: undefined });

    await expect(
      exportIdentityData({
        identity: GUEST_IDENTITY,
        migrationId: MIGRATION_ID,
        factory: withoutEnumeration,
      })
    ).rejects.toBeInstanceOf(DeviceEnumerationUnavailableError);
  });
});
