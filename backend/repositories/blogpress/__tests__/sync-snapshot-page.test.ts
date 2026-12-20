import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { createPostsRepository } from '@/backend/repositories/blogpress/posts';
import { decodeSyncCursor, encodeSyncCursor } from '@/backend/shared/sync-page';
import { SYNC_PAGE_SIZE, SYNC_TOMBSTONE_RETENTION_MS } from '@/shared/contracts/sync-page';

interface Result {
  data: unknown;
  error: unknown;
}

class PostsBuilder {
  constructor(
    private readonly calls: string[],
    private readonly result: () => Result
  ) {}

  private log(op: string) {
    this.calls.push(`posts:${op}`);
    return this;
  }

  select() {
    return this.log('select');
  }
  eq(column: string, value: unknown) {
    return this.log(`eq ${column}=${String(value)}`);
  }
  or(expression: string) {
    return this.log(`or ${expression}`);
  }
  order(column: string) {
    return this.log(`order ${column}`);
  }
  limit(count: number) {
    return this.log(`limit ${count}`);
  }
  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.result()).then(onfulfilled, onrejected);
  }
}

function makeClient(result: () => Result) {
  const calls: string[] = [];
  const from = vi.fn((table: string) => {
    expect(table).toBe('posts');
    return new PostsBuilder(calls, result);
  });
  return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const issuedAt = new Date(NOW).toISOString();

function row(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`,
    author_id: 'u-1',
    slug: `post-${index}`,
    content: `المحتوى ${index}`,
    status: 'draft',
    cover_image: null,
    meta_title: null,
    meta_desc: null,
    published_at: null,
    publish_at: null,
    view_count: 0,
    featured: false,
    community_visible: true,
    reading_time_minutes: 1,
    created_at: '2026-08-01T00:00:00.000Z',
    updated_at: '2026-08-01T00:00:00.000Z',
    server_updated_at: new Date(NOW - 60_000 + index).toISOString(),
    deleted_at: index % 2 ? '2026-12-01T00:00:00.000Z' : null,
    ...overrides,
  };
}

describe('BlogPress sync page (#2630)', () => {
  it('returns at most SYNC_PAGE_SIZE tombstone-inclusive rows, ordered by the keyset', async () => {
    const rows = Array.from({ length: SYNC_PAGE_SIZE + 1 }, (_, index) => row(index));
    const { client, calls } = makeClient(() => ({ data: rows, error: null }));
    const repo = createPostsRepository(client, () => NOW);

    const page = await repo.listPostsByAuthorIncludingDeleted('u-1');

    expect(page.posts).toHaveLength(SYNC_PAGE_SIZE);
    expect(page.hasMore).toBe(true);
    expect(page.resetRequired).toBe(true);
    expect(calls).toContain('posts:select');
    expect(calls).toContain('posts:eq author_id=u-1');
    expect(calls).not.toContain('posts:is deleted_at=null');
    expect(calls).toContain(`posts:limit ${SYNC_PAGE_SIZE + 1}`);
    expect(calls.indexOf('posts:order server_updated_at')).toBeLessThan(
      calls.indexOf('posts:order id')
    );
    expect(decodeSyncCursor(page.cursor).positions.posts).toEqual({
      stamp: rows[SYNC_PAGE_SIZE - 1]!.server_updated_at,
      id: rows[SYNC_PAGE_SIZE - 1]!.id,
      issuedAt,
    });
  });

  it('resumes after a fresh cursor with the (server_updated_at, id) tie-break', async () => {
    const stamp = new Date(NOW - 60_000).toISOString();
    const token = encodeSyncCursor({
      posts: { stamp, id: 'post-1', issuedAt },
    }) as string;
    const { client, calls } = makeClient(() => ({
      data: [row(1, { server_updated_at: stamp })],
      error: null,
    }));
    const repo = createPostsRepository(client, () => NOW);

    const page = await repo.listPostsByAuthorIncludingDeleted('u-1', decodeSyncCursor(token));

    expect(page.resetRequired).toBe(false);
    expect(calls).toContain(
      `posts:or server_updated_at.gt.${stamp},and(server_updated_at.eq.${stamp},id.gt.post-1)`
    );
  });

  it('starts a re-snapshot when the cursor predates tombstone retention', async () => {
    const oldIssuedAt = new Date(NOW - SYNC_TOMBSTONE_RETENTION_MS - 60_000).toISOString();
    const stamp = new Date(NOW - SYNC_TOMBSTONE_RETENTION_MS - 120_000).toISOString();
    const token = encodeSyncCursor({
      posts: { stamp, id: 'post-old', issuedAt: oldIssuedAt },
    }) as string;
    const { client, calls } = makeClient(() => ({
      data: [row(1, { server_updated_at: stamp })],
      error: null,
    }));
    const repo = createPostsRepository(client, () => NOW);

    const page = await repo.listPostsByAuthorIncludingDeleted('u-1', decodeSyncCursor(token));

    expect(page.resetRequired).toBe(true);
    expect(calls.some((call) => call.startsWith('posts:or '))).toBe(false);
    expect(decodeSyncCursor(page.cursor).positions.posts?.issuedAt).toBe(issuedAt);
  });

  it('treats a legacy bare-stamp cursor as predating paging and re-snapshots', async () => {
    const legacy = '2026-12-01T00:00:00.000Z';
    const { client, calls } = makeClient(() => ({ data: [row(1)], error: null }));
    const repo = createPostsRepository(client, () => NOW);

    const page = await repo.listPostsByAuthorIncludingDeleted('u-1', decodeSyncCursor(legacy));

    expect(page.resetRequired).toBe(true);
    expect(calls.some((call) => call.startsWith('posts:or '))).toBe(false);
  });

  it('keeps the sync set bounded across a create/delete cycle after retention', async () => {
    // One live row survived; the deleted post's tombstone was pruned past the
    // 90-day window, so a fresh snapshot carries only the live row.
    const live = row(0);
    const { client } = makeClient(() => ({ data: [live], error: null }));
    const repo = createPostsRepository(client, () => NOW);

    const fresh = await repo.listPostsByAuthorIncludingDeleted('u-1');

    expect(fresh.posts).toEqual([live]);
    expect(fresh.posts.some((post) => post.deleted_at)).toBe(false);
    expect(fresh.hasMore).toBe(false);
    expect(fresh.resetRequired).toBe(true);
  });
});
