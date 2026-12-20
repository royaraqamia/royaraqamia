import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/frontend/api/blogpress', () => ({ getSyncSnapshot: vi.fn() }));

import { BlogpressLocalStore } from '@/frontend/api/blogpress/local-store';
import { pullBlogpressData } from '@/frontend/api/blogpress/pull';
import { getSyncSnapshot } from '@/frontend/api/blogpress';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import type { Post } from '@/shared/contracts/blogpress';
import { SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';

const IDENTITY = userIdentity('u-1');

function post(overrides: Partial<Post> = {}): Post {
  return {
    id: 'post-1',
    author_id: 'author-1',
    slug: 'post-1',
    content: 'البداية',
    status: 'draft',
    cover_image: null,
    meta_title: null,
    meta_desc: null,
    published_at: null,
    publish_at: null,
    view_count: 0,
    featured: false,
    community_visible: false,
    reading_time_minutes: 1,
    created_at: '2026-08-18T08:00:00.000Z',
    updated_at: '2026-08-18T08:00:00.000Z',
    ...overrides,
  };
}

function snapshot(posts: Post[], overrides: Record<string, unknown> = {}) {
  return {
    posts,
    cursor: null as string | null,
    hasMore: false,
    resetRequired: false,
    ...overrides,
  };
}

describe('pullBlogpressData', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.mocked(getSyncSnapshot).mockReset();
  });

  it('merges the snapshot and reports the rows the server sent', async () => {
    vi.mocked(getSyncSnapshot).mockResolvedValue(
      snapshot([post(), post({ id: 'post-2', slug: 'post-2', content: 'الثاني' })])
    );

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      expect(await pullBlogpressData(store)).toBe(2);

      expect(await store.getDrafts()).toEqual([
        expect.objectContaining({ id: 'post-1', content: 'البداية' }),
        expect.objectContaining({ id: 'post-2', content: 'الثاني' }),
      ]);
      // The pull is a read, not a write: nothing was queued to flush.
      expect(await store.getOutbox()).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('leaves a queued local edit to the server copy the merge would clobber', async () => {
    vi.mocked(getSyncSnapshot).mockResolvedValue(
      snapshot([post({ id: 'post-2', slug: 'post-2', content: 'نسخة السِرفر' })])
    );

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      // The page holds `post-2` and has edited it: an unflushed edit must not be
      // clobbered by an older server copy (ADR-0029's pending-aware merge).
      await store.saveDraft({
        id: 'post-2',
        slug: 'post-2',
        content: 'مسوَّدة محليّة',
        coverImage: '',
        metaTitle: '',
        metaDesc: '',
      });
      const local = await store.getDraft('post-2');
      expect(local?.content).toBe('مسوَّدة محليّة');

      expect(await pullBlogpressData(store)).toBe(1);
      expect((await store.getDraft('post-2'))?.content).toBe('مسوَّدة محليّة');
      // The edit's intent survived the pull untouched.
      expect((await store.getOutbox()).map((entry) => entry.type)).toEqual(['post.save']);
    } finally {
      store.close();
    }
  });

  it('applies a server tombstone as a delete on this device', async () => {
    // A tombstone is the row's post-delete `updated_at`, so it is newer than
    // the local copy (which still holds the pre-delete timestamp).
    vi.mocked(getSyncSnapshot).mockResolvedValue(
      snapshot([
        post({ updated_at: '2026-09-18T08:00:00.000Z', deleted_at: '2026-09-18T08:00:00.000Z' }),
      ])
    );

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      await store.seedIfEmpty([post()]);
      expect(await pullBlogpressData(store)).toBe(1);
      expect((await store.getDraft('post-1'))?.deletedAt).toBe('2026-09-18T08:00:00.000Z');
    } finally {
      store.close();
    }
  });

  it('follows bounded pages and persists the cursor only after each page applied', async () => {
    const first = post({ id: 'post-1', slug: 'post-1' });
    const second = post({ id: 'post-2', slug: 'post-2' });
    const third = post({ id: 'post-3', slug: 'post-3' });
    vi.mocked(getSyncSnapshot)
      .mockResolvedValueOnce(snapshot([first, second], { cursor: 'v1.page-1', hasMore: true }))
      .mockResolvedValueOnce(snapshot([third], { cursor: 'v1.page-2', hasMore: false }));

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      expect(await pullBlogpressData(store)).toBe(3);
      expect(getSyncSnapshot).toHaveBeenCalledTimes(2);
      expect(getSyncSnapshot).toHaveBeenNthCalledWith(1, null);
      expect(getSyncSnapshot).toHaveBeenNthCalledWith(2, 'v1.page-1');
      expect((await store.getDrafts()).map((draft) => draft.id).sort()).toEqual([
        'post-1',
        'post-2',
        'post-3',
      ]);
      expect(await store.getSyncCursor()).toBe('v1.page-2');
    } finally {
      store.close();
    }
  });

  it('asks only for changes since the saved cursor on the next wake', async () => {
    vi.mocked(getSyncSnapshot)
      .mockResolvedValueOnce(snapshot([post()], { cursor: 'v1.saved', hasMore: false }))
      .mockResolvedValueOnce(
        snapshot([post({ id: 'post-2', slug: 'post-2' })], { cursor: 'v1.next' })
      );

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      await pullBlogpressData(store);
      await pullBlogpressData(store);

      expect(getSyncSnapshot).toHaveBeenNthCalledWith(1, null);
      expect(getSyncSnapshot).toHaveBeenNthCalledWith(2, 'v1.saved');
      expect(await store.getSyncCursor()).toBe('v1.next');
    } finally {
      store.close();
    }
  });

  it('yields after SYNC_PULL_MAX_PAGES and keeps the cursor for the next event', async () => {
    let page = 0;
    vi.mocked(getSyncSnapshot).mockImplementation(async () => {
      page += 1;
      return snapshot([], { cursor: `v1.page-${page}`, hasMore: true });
    });

    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      await pullBlogpressData(store);
      expect(getSyncSnapshot).toHaveBeenCalledTimes(SYNC_PULL_MAX_PAGES);
      expect(await store.getSyncCursor()).toBe(`v1.page-${SYNC_PULL_MAX_PAGES}`);
    } finally {
      store.close();
    }
  });

  it('does not advance the cursor when the page merge fails', async () => {
    vi.mocked(getSyncSnapshot).mockResolvedValueOnce(
      snapshot([post()], { cursor: 'v1.page-1', hasMore: true })
    );
    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      vi.spyOn(store, 'mergeServerData').mockRejectedValueOnce(new Error('storage full'));
      await expect(pullBlogpressData(store)).rejects.toThrow('storage full');
      expect(await store.getSyncCursor()).toBeNull();
    } finally {
      store.close();
    }
  });

  it('re-snapshots on resetRequired: drops pruned tombstones and keeps queued drafts', async () => {
    const pruned = post({
      id: 'stale',
      slug: 'stale',
      deleted_at: '2026-09-01T00:00:00.000Z',
    });
    const live = post({ id: 'live', slug: 'live' });
    const store = await BlogpressLocalStore.open(IDENTITY);
    try {
      await store.mergeServerData([pruned, live]);
      await store.saveDraft({
        id: 'pending',
        slug: 'pending',
        content: 'مسوَّدة لم تُفلش',
        coverImage: '',
        metaTitle: '',
        metaDesc: '',
      });

      vi.mocked(getSyncSnapshot).mockResolvedValue({
        posts: [live],
        cursor: 'v1.snapshot',
        hasMore: false,
        resetRequired: true,
      });

      await pullBlogpressData(store);

      const drafts = await store.getDrafts();
      expect(drafts.map((draft) => draft.id).sort()).toEqual(['live', 'pending']);
      expect(await store.getDraft('stale')).toBeNull();
      expect((await store.getOutbox()).some((entry) => entry.type === 'post.save')).toBe(true);
      expect(await store.getSyncCursor()).toBe('v1.snapshot');
    } finally {
      store.close();
    }
  });
});
