import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { listLiveReadKeys, registerLiveReadKey } from '@/frontend/state/cached-read/registry';
import {
  READ_CACHE_MAX_AGE_MS,
  READ_CACHE_MAX_ENTRIES,
  READ_CACHE_MAX_ENTRY_BYTES,
  clearAllReadCaches,
  clearStoreEntries,
  pruneStoreEntries,
  readDurableUsage,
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

  it('prunes expired entries on boot without touching identity facts or a live route', async () => {
    const now = Date.now();
    const old = now - READ_CACHE_MAX_AGE_MS - 1_000;
    await writeStoreEntry(IDENTITY, 'stale', 1, { data: 'stale', updatedAt: old }, FACTORY);
    await writeStoreEntry(
      IDENTITY,
      'assistant:general',
      1,
      { data: 'face', updatedAt: old },
      FACTORY
    );
    await writeStoreEntry(IDENTITY, 'current', 1, { data: 'live', updatedAt: old }, FACTORY);
    await writeStoreEntry(IDENTITY, 'fresh', 1, { data: 'fresh', updatedAt: now }, FACTORY);

    const dropped = await pruneStoreEntries(IDENTITY, { now, keep: ['current'] }, FACTORY);

    expect(dropped).toBe(1);
    expect((await readDurableUsage(IDENTITY, FACTORY))?.count).toBe(3);
    await expect(readStoreEntry(IDENTITY, 'stale', 1, Infinity, FACTORY)).resolves.toBeNull();
    await expect(
      readStoreEntry(IDENTITY, 'assistant:general', 1, Infinity, FACTORY)
    ).resolves.toEqual({ data: 'face', updatedAt: old });
    await expect(readStoreEntry(IDENTITY, 'current', 1, Infinity, FACTORY)).resolves.toEqual({
      data: 'live',
      updatedAt: old,
    });
    await expect(readStoreEntry(IDENTITY, 'fresh', 1, Infinity, FACTORY)).resolves.toEqual({
      data: 'fresh',
      updatedAt: now,
    });
  });

  it('keeps a key registered by a mounted route through the prune', async () => {
    const old = Date.now() - READ_CACHE_MAX_AGE_MS - 1_000;
    await writeStoreEntry(IDENTITY, 'live', 1, { data: 'live', updatedAt: old }, FACTORY);
    const release = registerLiveReadKey(IDENTITY, 'live');
    try {
      const dropped = await pruneStoreEntries(
        IDENTITY,
        { keep: listLiveReadKeys(IDENTITY) },
        FACTORY
      );
      expect(dropped).toBe(0);
      await expect(readStoreEntry(IDENTITY, 'live', 1, Infinity, FACTORY)).resolves.toEqual({
        data: 'live',
        updatedAt: old,
      });
    } finally {
      release();
    }
  });

  it('evicts least-recently-used entries down to 90% when the ceiling is exceeded', async () => {
    const now = vi.spyOn(Date, 'now');
    let clock = 1_000;
    now.mockImplementation(() => {
      clock += 1;
      return clock;
    });
    try {
      for (let index = 0; index < READ_CACHE_MAX_ENTRIES; index += 1) {
        await writeStoreEntry(
          IDENTITY,
          `entry-${String(index).padStart(3, '0')}`,
          1,
          { data: index, updatedAt: 1 },
          FACTORY
        );
      }
      await readStoreEntry(IDENTITY, 'entry-000', 1, Infinity, FACTORY);
      await writeStoreEntry(IDENTITY, 'entry-over', 1, { data: 'new', updatedAt: 1 }, FACTORY);

      const expected = Math.floor(READ_CACHE_MAX_ENTRIES * 0.9);
      expect((await readDurableUsage(IDENTITY, FACTORY))?.count).toBe(expected);
      await expect(
        readStoreEntry(IDENTITY, 'entry-000', 1, Infinity, FACTORY)
      ).resolves.not.toBeNull();
      await expect(readStoreEntry(IDENTITY, 'entry-001', 1, Infinity, FACTORY)).resolves.toBeNull();
      await expect(readStoreEntry(IDENTITY, 'entry-over', 1, Infinity, FACTORY)).resolves.toEqual({
        data: 'new',
        updatedAt: 1,
      });
    } finally {
      now.mockRestore();
    }
  });

  it('evicts to 90% and retries once on QuotaExceededError', async () => {
    for (let index = 0; index < 190; index += 1) {
      await writeStoreEntry(
        IDENTITY,
        `quota-${String(index).padStart(3, '0')}`,
        1,
        { data: index, updatedAt: 1 },
        FACTORY
      );
    }

    const originalPut = FakeObjectStore.prototype.put;
    let quotaFailures = 1;
    const put = vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey
    ) {
      if (quotaFailures > 0) {
        quotaFailures -= 1;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return originalPut.call(this, value, key);
    } as typeof originalPut);

    try {
      const written = await writeStoreEntry(
        IDENTITY,
        'quota-new',
        1,
        { data: 'new', updatedAt: 2 },
        FACTORY
      );

      expect(written).toBe(true);
      expect(quotaFailures).toBe(0);
      expect((await readDurableUsage(IDENTITY, FACTORY))?.count).toBe(
        Math.floor(READ_CACHE_MAX_ENTRIES * 0.9) + 1
      );
      await expect(readStoreEntry(IDENTITY, 'quota-new', 1, Infinity, FACTORY)).resolves.toEqual({
        data: 'new',
        updatedAt: 2,
      });
    } finally {
      put.mockRestore();
    }
  });

  it('drops the write without throwing when the quota refusal survives the retry', async () => {
    await writeStoreEntry(IDENTITY, 'kept', 1, { data: 'kept', updatedAt: 1 }, FACTORY);

    const put = vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    try {
      await expect(
        writeStoreEntry(IDENTITY, 'refused', 1, { data: 'refused', updatedAt: 2 }, FACTORY)
      ).resolves.toBe(false);
    } finally {
      put.mockRestore();
    }
  });
});
