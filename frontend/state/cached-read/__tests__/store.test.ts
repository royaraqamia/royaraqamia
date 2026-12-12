import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import {
  READ_CACHE_MAX_ENTRY_BYTES,
  clearAllReadCaches,
  clearStoreEntries,
  readStoreEntry,
  removeStoreEntry,
  writeStoreEntry,
} from '@/frontend/state/cached-read/store';

const IDENTITY = userIdentity('store-test');
const FACTORY = new IDBFactory();

afterEach(async () => {
  await clearAllReadCaches(FACTORY);
});

describe('the durable read cache', () => {
  it('round-trips one answer with its own stamp', async () => {
    await writeStoreEntry(
      IDENTITY,
      'screen',
      1,
      { data: { rows: [1, 2] }, updatedAt: 123 },
      FACTORY
    );

    await expect(readStoreEntry(IDENTITY, 'screen', 1, Infinity, FACTORY)).resolves.toEqual({
      data: { rows: [1, 2] },
      updatedAt: 123,
    });
  });

  it('answers null for another identity', async () => {
    await writeStoreEntry(IDENTITY, 'screen', 1, { data: 'mine', updatedAt: 1 }, FACTORY);

    await expect(
      readStoreEntry(userIdentity('someone-else'), 'screen', 1, Infinity, FACTORY)
    ).resolves.toBeNull();
  });

  it('refuses a copy written by a different shape version', async () => {
    await writeStoreEntry(IDENTITY, 'screen', 1, { data: 'old', updatedAt: 1 }, FACTORY);

    await expect(readStoreEntry(IDENTITY, 'screen', 2, Infinity, FACTORY)).resolves.toBeNull();
    await expect(readStoreEntry(IDENTITY, 'screen', 1, Infinity, FACTORY)).resolves.toBeNull();
  });

  it('drops a copy older than the caller allows', async () => {
    await writeStoreEntry(
      IDENTITY,
      'screen',
      1,
      { data: 'old', updatedAt: Date.now() - 60_000 },
      FACTORY
    );

    await expect(readStoreEntry(IDENTITY, 'screen', 1, 1_000, FACTORY)).resolves.toBeNull();
  });

  it('forgets one entry and keeps its neighbours', async () => {
    await writeStoreEntry(IDENTITY, 'a', 1, { data: 'a', updatedAt: 1 }, FACTORY);
    await writeStoreEntry(IDENTITY, 'b', 1, { data: 'b', updatedAt: 2 }, FACTORY);

    await removeStoreEntry(IDENTITY, 'a', FACTORY);

    await expect(readStoreEntry(IDENTITY, 'a', 1, Infinity, FACTORY)).resolves.toBeNull();
    await expect(readStoreEntry(IDENTITY, 'b', 1, Infinity, FACTORY)).resolves.toEqual({
      data: 'b',
      updatedAt: 2,
    });
  });

  it('empties one identity without touching the schema', async () => {
    await writeStoreEntry(IDENTITY, 'a', 1, { data: 'a', updatedAt: 1 }, FACTORY);

    await clearStoreEntries(IDENTITY, FACTORY);

    await expect(readStoreEntry(IDENTITY, 'a', 1, Infinity, FACTORY)).resolves.toBeNull();
  });

  it('refuses a value too large to be a screen', async () => {
    const written = await writeStoreEntry(
      IDENTITY,
      'huge',
      1,
      { data: 'x'.repeat(READ_CACHE_MAX_ENTRY_BYTES + 1), updatedAt: 1 },
      FACTORY
    );

    expect(written).toBe(false);
    await expect(readStoreEntry(IDENTITY, 'huge', 1, Infinity, FACTORY)).resolves.toBeNull();
  });
});
