import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  GUEST_IDENTITY,
  localStoreName,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  deleteIdentityData,
  deleteLegacyReadCacheData,
} from '@/frontend/shared/local-store/migration-delete';

/**
 * #2514: the old origin deletes one identity's databases, and only after the
 * bundle has pulled. The two things to hold: nothing outside that identity is
 * touched, and the member's own store is not deleted by a guest confirmation.
 */

const USER_ID = '11111111-2222-4333-8444-555555555555';

function seed(factory: IDBFactory, name: string, store: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).put({ id: 'one' });
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

async function names(factory: IDBFactory): Promise<string[]> {
  const rows = await factory.databases();
  return rows.map((row) => row.name ?? '');
}

describe('deleteIdentityData', () => {
  it('deletes the confirmed identity and leaves the other one alone', async () => {
    const factory = new IDBFactory();
    await seed(factory, localStoreName('habitflow', GUEST_IDENTITY), 'habits');
    await seed(factory, localStoreName('notes', GUEST_IDENTITY), 'notes');
    await seed(factory, localStoreName('habitflow', userIdentity(USER_ID)), 'habits');

    const deleted = await deleteIdentityData({ identity: GUEST_IDENTITY, factory });

    expect(deleted).toBe(2);
    expect(await names(factory)).toEqual([localStoreName('habitflow', userIdentity(USER_ID))]);
  });

  it('finds nothing to delete on a device that already cleaned up', async () => {
    const deleted = await deleteIdentityData({
      identity: GUEST_IDENTITY,
      factory: new IDBFactory(),
    });

    expect(deleted).toBe(0);
  });

  it('deletes the confirmed identity’s legacy plaintext read cache with its stores (#2584)', async () => {
    const factory = new IDBFactory();
    await seed(factory, localStoreName('habitflow', GUEST_IDENTITY), 'habits');
    await seed(factory, `readcache__${GUEST_IDENTITY}`, 'entries');
    await seed(factory, `readcache__${userIdentity(USER_ID)}`, 'entries');

    const deleted = await deleteIdentityData({ identity: GUEST_IDENTITY, factory });

    expect(deleted).toBe(2);
    expect(await names(factory)).toEqual([`readcache__${userIdentity(USER_ID)}`]);
  });

  it('deletes every legacy read cache when the old origin cleanup completes (#2584)', async () => {
    const factory = new IDBFactory();
    await seed(factory, 'readcache__guest', 'entries');
    await seed(factory, `readcache__${userIdentity(USER_ID)}`, 'entries');
    await seed(factory, localStoreName('notes', GUEST_IDENTITY), 'notes');

    const deleted = await deleteLegacyReadCacheData({ factory });

    expect(deleted).toBe(2);
    expect(await names(factory)).toEqual([localStoreName('notes', GUEST_IDENTITY)]);
  });
});
