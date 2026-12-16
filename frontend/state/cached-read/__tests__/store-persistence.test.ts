import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';

const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');

function setStorage(value: unknown) {
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage);
  else Reflect.deleteProperty(navigator, 'storage');
});

describe('the durable read cache persistence request', () => {
  it('asks once at first open and tolerates a refusal', async () => {
    const persist = vi.fn(async () => false);
    setStorage({ persisted: vi.fn(async () => false), persist });
    vi.resetModules();

    const store = await import('@/frontend/state/cached-read/store');
    const identity = userIdentity('persist-test');
    const factory = new IDBFactory();

    await expect(
      store.writeStoreEntry(identity, 'screen', 1, { data: 'ok', updatedAt: 1 }, factory)
    ).resolves.toBe(true);
    await store.writeStoreEntry(identity, 'other', 1, { data: 'ok', updatedAt: 2 }, factory);

    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    await expect(store.readStoreEntry(identity, 'screen', 1, Infinity, factory)).resolves.toEqual({
      data: 'ok',
      updatedAt: 1,
    });

    await store.clearAllReadCaches(factory);
  });
});
