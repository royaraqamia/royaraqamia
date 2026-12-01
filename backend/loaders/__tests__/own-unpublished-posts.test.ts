import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockListPostsByAuthor = vi.fn();
const mockCreateModule = vi.fn();

vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}));

vi.mock('@/backend/config/supabase', () => ({
  getPublicSupabase: () => ({}),
}));

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: (...args: unknown[]) => {
    mockCreateModule(...args);
    return {
      repository: { listPostsByAuthor: (...args: unknown[]) => mockListPostsByAuthor(...args) },
    };
  },
  createBlogpressAdminPostsModule: () => ({
    repository: { getPostAuthor: async () => null },
  }),
}));

vi.mock('@/backend/config/users', () => ({
  createPublicUsersRepositoryServer: () => ({ getByUsername: async () => null }),
}));

import { loadOwnUnpublishedPosts } from '@/backend/loaders/community';
import type { Post } from '@/shared/contracts/blogpress';

const client = { tag: 'viewer-client' } as never;

function post(id: string, status: Post['status'], updatedAt: string): Post {
  return {
    id,
    author_id: 'u-1',
    slug: `post-${id}`,
    content: `body ${id}`,
    status,
    cover_image: null,
    meta_title: null,
    meta_desc: null,
    published_at: status === 'published' ? updatedAt : null,
    publish_at: status === 'scheduled' ? '2030-01-01T00:00:00.000Z' : null,
    view_count: 0,
    featured: false,
    community_visible: false,
    reading_time_minutes: 1,
    created_at: updatedAt,
    updated_at: updatedAt,
  };
}

describe('loadOwnUnpublishedPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPostsByAuthor.mockResolvedValue([]);
  });

  it('reads with the viewer client and keeps only drafts and scheduled rows', async () => {
    mockListPostsByAuthor.mockResolvedValue([
      post('published', 'published', '2026-01-03T00:00:00.000Z'),
      post('older-draft', 'draft', '2026-01-01T00:00:00.000Z'),
      post('scheduled', 'scheduled', '2026-01-02T00:00:00.000Z'),
    ]);

    await expect(loadOwnUnpublishedPosts(client, 'u-1')).resolves.toEqual([
      expect.objectContaining({ id: 'scheduled' }),
      expect.objectContaining({ id: 'older-draft' }),
    ]);
    expect(mockCreateModule).toHaveBeenCalledWith(client);
    expect(mockListPostsByAuthor).toHaveBeenCalledWith('u-1');
  });

  it('answers an empty list when the viewer owns no unpublished row', async () => {
    mockListPostsByAuthor.mockResolvedValue([post('published', 'published', '2026-01-01')]);
    await expect(loadOwnUnpublishedPosts(client, 'u-1')).resolves.toEqual([]);
  });
});
