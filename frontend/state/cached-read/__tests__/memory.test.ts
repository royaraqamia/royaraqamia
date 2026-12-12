import { beforeEach, describe, expect, it } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import {
  clearMemoryCache,
  getMemoryRevision,
  readMemoryEntry,
  removeMemoryEntry,
  writeMemoryEntry,
} from '@/frontend/state/cached-read/memory';

const IDENTITY = userIdentity('memory-test');

describe('the in-memory read cache', () => {
  beforeEach(() => clearMemoryCache());

  it('answers the stored entry for the identity and version that wrote it', () => {
    writeMemoryEntry(IDENTITY, 'screen', 1, { data: { rows: [1, 2] }, updatedAt: 100 });

    expect(readMemoryEntry(IDENTITY, 'screen', 1)).toEqual({
      data: { rows: [1, 2] },
      updatedAt: 100,
      version: 1,
    });
  });

  it('is partitioned by identity', () => {
    writeMemoryEntry(IDENTITY, 'screen', 1, { data: 'mine', updatedAt: 1 });

    expect(readMemoryEntry(userIdentity('other'), 'screen', 1)).toBeNull();
  });

  it('ignores another shape version until it is written again', () => {
    writeMemoryEntry(IDENTITY, 'screen', 1, { data: 'old', updatedAt: 1 });

    expect(readMemoryEntry(IDENTITY, 'screen', 2)).toBeNull();
  });

  it('keeps the entry reference stable between reads', () => {
    writeMemoryEntry(IDENTITY, 'screen', 1, { data: 'same', updatedAt: 1 });

    expect(readMemoryEntry(IDENTITY, 'screen', 1)).toBe(readMemoryEntry(IDENTITY, 'screen', 1));
  });

  it('notifies one revision per write and removal, never on a read', () => {
    const before = getMemoryRevision();

    writeMemoryEntry(IDENTITY, 'screen', 1, { data: 'a', updatedAt: 1 });
    expect(getMemoryRevision()).toBe(before + 1);

    removeMemoryEntry(IDENTITY, 'screen');
    expect(getMemoryRevision()).toBe(before + 2);
    expect(readMemoryEntry(IDENTITY, 'screen', 1)).toBeNull();
  });
});
