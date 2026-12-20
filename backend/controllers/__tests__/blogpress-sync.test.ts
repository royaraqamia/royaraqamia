import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetAuthUser = vi.fn();
const mockRepository = {
  listPostsByAuthorIncludingDeleted: vi.fn(),
};

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => {
      const { user, supabase } = await mockGetAuthUser();
      return { user, client: supabase };
    },
  });
});

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: () => ({ repository: mockRepository }),
}));

import { RepositoryError } from '@/backend/shared/repository-error';
import { syncBlogpress } from '@/backend/controllers/blogpress';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const IDENTITY = {
  userId: 'u-1',
  userEmail: 'author@b.com',
  supabase: {},
} as unknown as SessionIdentity;

const EMPTY_PAGE = {
  posts: [],
  cursor: null,
  hasMore: false,
  resetRequired: true,
};

describe('blogpress sync controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'a@b.com' },
      supabase: {},
    });
    mockRepository.listPostsByAuthorIncludingDeleted.mockResolvedValue(EMPTY_PAGE);
  });

  it('returns one bounded page scoped to the session user', async () => {
    const post = { id: 'p-1', author_id: 'u-1', slug: 'p-1' };
    const page = {
      posts: [post],
      cursor: 'v1.next',
      hasMore: true,
      resetRequired: false,
    };
    mockRepository.listPostsByAuthorIncludingDeleted.mockResolvedValue(page);

    const result = await syncBlogpress(IDENTITY);

    expect(result).toEqual(expect.objectContaining({ status: 200, body: page }));
    // `no-store` is the authenticated seam's, applied by the descriptor.
    expect(mockRepository.listPostsByAuthorIncludingDeleted).toHaveBeenCalledWith('u-1', {
      since: null,
      positions: {},
    });
  });

  it('decodes the since cursor before calling the repository', async () => {
    const token = 'v1.' + Buffer.from(JSON.stringify({})).toString('base64url');
    await syncBlogpress(IDENTITY, new URLSearchParams({ since: token }));

    expect(mockRepository.listPostsByAuthorIncludingDeleted).toHaveBeenCalledWith('u-1', {
      since: null,
      positions: {},
    });
  });

  it('refuses an unparseable cursor with 400 before touching the repository', async () => {
    const result = await syncBlogpress(IDENTITY, new URLSearchParams({ since: 'not-a-date' }));

    expect(result).toEqual(
      expect.objectContaining({
        status: 400,
        body: expect.objectContaining({ success: false }),
      })
    );
    expect(mockRepository.listPostsByAuthorIncludingDeleted).not.toHaveBeenCalled();
  });

  it('answers 500 for a data-access failure, so the pull backs off instead of advancing', async () => {
    mockRepository.listPostsByAuthorIncludingDeleted.mockRejectedValue(
      new RepositoryError('listPostsByAuthorIncludingDeleted', new Error('connection reset'))
    );

    const result = await syncBlogpress(IDENTITY);

    expect(result).toEqual(expect.objectContaining({ status: 500 }));
  });
});
