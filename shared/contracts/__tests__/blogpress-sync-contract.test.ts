import { describe, expect, it } from 'vitest';

import { POST_BODY_MAX } from '@/shared/contracts/community-constants';
import { PostSchema } from '@/shared/contracts/community';
import { BlogpressPostSaveSchema, BlogpressSyncSnapshotSchema } from '@/shared/contracts/blogpress';
import { SYNC_PAGE_SIZE } from '@/shared/contracts/sync-page';

const save = {
  id: '11111111-1111-7111-8111-111111111111',
  clientId: '22222222-2222-7222-8222-222222222222',
  slug: 'hello',
  content: 'نص',
  cover_image: '',
  meta_title: '',
  meta_desc: '',
  updatedAt: '2026-12-18T00:00:00.000Z',
};

describe('BlogPress sync contract (#2630)', () => {
  it('bounds post content with POST_BODY_MAX on both write contracts', () => {
    expect(
      PostSchema.safeParse({ slug: 'hello', content: 'x'.repeat(POST_BODY_MAX) }).success
    ).toBe(true);
    expect(
      PostSchema.safeParse({ slug: 'hello', content: 'x'.repeat(POST_BODY_MAX + 1) }).success
    ).toBe(false);
    expect(
      BlogpressPostSaveSchema.safeParse({ ...save, content: 'x'.repeat(POST_BODY_MAX) }).success
    ).toBe(true);
    expect(
      BlogpressPostSaveSchema.safeParse({ ...save, content: 'x'.repeat(POST_BODY_MAX + 1) }).success
    ).toBe(false);
  });

  it('carries the paging cursor, hasMore and resetRequired on the sync body', () => {
    const body = {
      posts: [],
      cursor: 'v1.next',
      hasMore: true,
      resetRequired: false,
    };
    expect(BlogpressSyncSnapshotSchema.parse(body)).toEqual(body);
    expect(BlogpressSyncSnapshotSchema.safeParse({ posts: [] }).success).toBe(false);
  });

  it('keeps a worst-case full page under the response byte ceiling', () => {
    // JSON escaping of one character is at most six ASCII bytes (`\uXXXX`),
    // so a full page of maximal bodies stays below 200 MiB.
    const perPostBytes = 6 * POST_BODY_MAX + 2048;
    const fullPageBytes = SYNC_PAGE_SIZE * perPostBytes;
    expect(fullPageBytes).toBeLessThan(200 * 1024 * 1024);
  });
});
