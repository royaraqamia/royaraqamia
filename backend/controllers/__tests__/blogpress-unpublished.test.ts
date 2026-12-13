import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRepository = {
  listPostsByAuthor: vi.fn(),
};

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: () => ({ repository: mockRepository }),
}));

import { listOwnUnpublishedPosts } from '@/backend/controllers/blogpress';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';
import type { Post } from '@/shared/contracts/blogpress';

const IDENTITY = {
  userId: 'u-1',
  userEmail: 'author@b.com',
  supabase: {},
} as unknown as SessionIdentity;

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

/**
 * The profile's drafts left the server render when the document became public
 * (ADR-0255's 2026-12-13 amendment). The route this reads is the caller's own
 * rows and nothing else, which is what keeps a cached profile from carrying
 * one account's unpublished work into another's.
 */
describe('listOwnUnpublishedPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRepository.listPostsByAuthor.mockResolvedValue([]);
  });

  it('reads as the session user and keeps only drafts and scheduled rows', async () => {
    mockRepository.listPostsByAuthor.mockResolvedValue([
      post('published', 'published', '2026-01-03T00:00:00.000Z'),
      post('older-draft', 'draft', '2026-01-01T00:00:00.000Z'),
      post('scheduled', 'scheduled', '2026-01-02T00:00:00.000Z'),
    ]);

    const result = await listOwnUnpublishedPosts(IDENTITY);

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: {
          posts: [
            expect.objectContaining({ id: 'scheduled' }),
            expect.objectContaining({ id: 'older-draft' }),
          ],
        },
      })
    );
    // The handle is never an argument: only the session's own id is read.
    expect(mockRepository.listPostsByAuthor).toHaveBeenCalledWith('u-1');
  });

  it('answers an empty list when the caller owns no unpublished row', async () => {
    mockRepository.listPostsByAuthor.mockResolvedValue([
      post('published', 'published', '2026-01-01'),
    ]);

    await expect(listOwnUnpublishedPosts(IDENTITY)).resolves.toEqual(
      expect.objectContaining({ status: 200, body: { posts: [] } })
    );
  });
});
