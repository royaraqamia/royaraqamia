import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/frontend/api/linksnap', () => ({
  getLinksnapSyncSnapshot: vi.fn(),
}));

import { getLinksnapSyncSnapshot } from '@/frontend/api/linksnap';
import { pullLinksnapData } from '@/frontend/api/linksnap/pull';
import { LinksnapLocalStore, type LinkRecord } from '@/frontend/api/linksnap/local-store';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';

const IDENTITY = userIdentity('u-1');

function serverLink(overrides: Partial<LinkRecord> = {}) {
  return {
    clientId: '11111111-1111-7111-8111-111111111111',
    code: 'abc123',
    originalUrl: 'https://example.com',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    expiresAt: null,
    isBlocked: false,
    passwordProtected: false,
    deletedAt: null,
    status: 'active' as const,
    ...overrides,
  };
}

describe('pullLinksnapData paging and tombstone retention (#2573)', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.mocked(getLinksnapSyncSnapshot).mockReset();
  });

  it('follows bounded pages with the persisted cursor without re-downloading page one', async () => {
    const first = serverLink({ clientId: 'a', code: 'code-a' });
    const second = serverLink({ clientId: 'b', code: 'code-b' });
    const third = serverLink({ clientId: 'c', code: 'code-c' });
    vi.mocked(getLinksnapSyncSnapshot)
      .mockResolvedValueOnce({
        links: [first, second],
        cursor: 'v1.page-1',
        hasMore: true,
        resetRequired: false,
      })
      .mockResolvedValueOnce({
        links: [third],
        cursor: 'v1.page-2',
        hasMore: false,
        resetRequired: false,
      });

    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      expect(await pullLinksnapData(store)).toBe(3);
      expect(getLinksnapSyncSnapshot).toHaveBeenCalledTimes(2);
      expect(getLinksnapSyncSnapshot).toHaveBeenNthCalledWith(1, null);
      expect(getLinksnapSyncSnapshot).toHaveBeenNthCalledWith(2, 'v1.page-1');
      expect((await store.getLinks()).map((link) => link.clientId).sort()).toEqual(['a', 'b', 'c']);
      expect(await store.getSyncCursor()).toBe('v1.page-2');
    } finally {
      store.close();
    }
  });

  it('resumes from the cursor already held by the store', async () => {
    vi.mocked(getLinksnapSyncSnapshot).mockResolvedValue({
      links: [],
      cursor: 'v1.resumed',
      hasMore: false,
      resetRequired: false,
    });

    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      await store.setSyncCursor('v1.held');
      await pullLinksnapData(store);
      expect(getLinksnapSyncSnapshot).toHaveBeenCalledWith('v1.held');
      expect(await store.getSyncCursor()).toBe('v1.resumed');
    } finally {
      store.close();
    }
  });

  it('yields after SYNC_PULL_MAX_PAGES and keeps the cursor for the next event', async () => {
    let page = 0;
    vi.mocked(getLinksnapSyncSnapshot).mockImplementation(async () => {
      page += 1;
      return {
        links: [],
        cursor: `v1.page-${page}`,
        hasMore: true,
        resetRequired: false,
      };
    });

    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      await pullLinksnapData(store);
      expect(getLinksnapSyncSnapshot).toHaveBeenCalledTimes(SYNC_PULL_MAX_PAGES);
      expect(await store.getSyncCursor()).toBe(`v1.page-${SYNC_PULL_MAX_PAGES}`);
    } finally {
      store.close();
    }
  });

  it('does not loop on a page that claims more but carries no cursor', async () => {
    vi.mocked(getLinksnapSyncSnapshot).mockResolvedValue({
      links: [],
      cursor: null,
      hasMore: true,
      resetRequired: false,
    });

    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      expect(await pullLinksnapData(store)).toBe(0);
      expect(getLinksnapSyncSnapshot).toHaveBeenCalledTimes(1);
    } finally {
      store.close();
    }
  });

  it('persists the cursor after every page so an interrupted pull resumes', async () => {
    vi.mocked(getLinksnapSyncSnapshot)
      .mockResolvedValueOnce({
        links: [serverLink({ clientId: 'a', code: 'code-a' })],
        cursor: 'v1.page-1',
        hasMore: true,
        resetRequired: false,
      })
      .mockRejectedValueOnce(new Error('network down'));

    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      await expect(pullLinksnapData(store)).rejects.toThrow('network down');
      expect(await store.getSyncCursor()).toBe('v1.page-1');
      expect(await store.getLinks()).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('applies a tombstone delivered on a later page so a delete converges on another device', async () => {
    const live = serverLink({ clientId: 'live', code: 'live1' });
    const doomed = serverLink({ clientId: 'doomed', code: 'dead1' });
    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      await store.mergeServerData([live, doomed]);
      expect(await store.getLinks()).toHaveLength(2);

      const deleted = serverLink({
        clientId: 'doomed',
        code: 'dead1',
        updatedAt: '2026-12-16T00:00:00.000Z',
        deletedAt: '2026-12-16T00:00:00.000Z',
      });
      vi.mocked(getLinksnapSyncSnapshot)
        .mockResolvedValueOnce({
          links: [live],
          cursor: 'v1.page-1',
          hasMore: true,
          resetRequired: false,
        })
        .mockResolvedValueOnce({
          links: [deleted],
          cursor: 'v1.page-2',
          hasMore: false,
          resetRequired: false,
        });

      await pullLinksnapData(store);

      expect((await store.getLinks()).map((link) => link.clientId)).toEqual(['live']);
      expect(
        (await store.getAllLinks()).find((link) => link.clientId === 'doomed')?.deletedAt
      ).toBe(deleted.deletedAt);
    } finally {
      store.close();
    }
  });

  it('re-snapshots when resetRequired: drops pruned confirmed rows and keeps queued writes', async () => {
    const stale = serverLink({ clientId: 'stale', code: 'stale1' });
    const live = serverLink({ clientId: 'live', code: 'live1' });
    const store = await LinksnapLocalStore.open(IDENTITY);
    try {
      // Confirmed rows: both are in the store with no queued intent.
      await store.mergeServerData([stale, live]);
      // A pending local create must survive the re-snapshot.
      const pending = await store.createLink({ originalUrl: 'https://pending.example' });

      vi.mocked(getLinksnapSyncSnapshot).mockResolvedValue({
        links: [live],
        cursor: 'v1.snapshot',
        hasMore: false,
        resetRequired: true,
      });

      await pullLinksnapData(store);

      const links = await store.getLinks();
      expect(links.map((link) => link.clientId).sort()).toEqual(
        [live.clientId, pending.clientId].sort()
      );
      expect(links.find((link) => link.clientId === 'stale')).toBeUndefined();
      expect(links.find((link) => link.clientId === pending.clientId)?.originalUrl).toBe(
        'https://pending.example'
      );
      expect((await store.getOutbox()).some((entry) => entry.type === 'link.create')).toBe(true);
      expect(await store.getSyncCursor()).toBe('v1.snapshot');
    } finally {
      store.close();
    }
  });
});
