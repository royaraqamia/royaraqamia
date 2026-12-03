import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockListMembers = vi.fn();
const mockPublishedAuthorIds = vi.fn();

/*
 * The roster and the sitemap are two surfaces now: the hub lists every visible
 * member, while the crawler's index keeps #1952's author floor. `unstable_cache`
 * is the tag store, not either rule, so it is the identity here.
 */
vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}));

vi.mock('@/backend/config/supabase', () => ({
  getPublicSupabase: () => ({}),
}));

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: () => ({
    repository: {
      getPublishedAuthorIds: (...args: unknown[]) => mockPublishedAuthorIds(...args),
    },
  }),
}));

vi.mock('@/backend/config/users', () => ({
  createPublicUsersRepositoryServer: () => ({
    list: (...args: unknown[]) => mockListMembers(...args),
  }),
}));

import { loadCommunityMemberHandles, loadCommunityMembers } from '@/backend/loaders/community';
import { encodeMemberCursor } from '@/backend/repositories/users/member-cursor';
import type { PublicUser } from '@/shared/contracts/users';

function member(id: string, username: string): PublicUser {
  return {
    id,
    username,
    name: username,
    avatar_url: null,
    bio: null,
    verified: true,
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

/** A keyset cursor only accepts UUID ids, so paged fixtures use real ones. */
function pagedMember(index: number): PublicUser {
  const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  return { ...member(id, `m${index}`), created_at: '2026-01-01T00:00:00.000Z' };
}

const authors = [member('u-1', 'ahmad'), member('u-2', 'reem')];
const nonAuthor = member('u-3', 'new-member');
const roster = [...authors, nonAuthor];

describe('loadCommunityMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMembers.mockResolvedValue(roster);
    mockPublishedAuthorIds.mockResolvedValue(['u-1']);
  });

  it('lists members who have never published, on the first page', async () => {
    await expect(loadCommunityMembers()).resolves.toEqual({
      members: roster,
      nextCursor: null,
    });
    expect(mockListMembers).toHaveBeenCalledWith(51, null);
  });

  it('reads a requested cursor instead of starting over', async () => {
    const firstPage = Array.from({ length: 51 }, (_, index) => pagedMember(index));
    const cursor = encodeMemberCursor({
      createdAt: firstPage[49]!.created_at!,
      id: firstPage[49]!.id,
    });
    mockListMembers.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(roster);

    const result = await loadCommunityMembers([cursor]);

    expect(result.members).toEqual([...firstPage.slice(0, 50), ...roster]);
    expect(mockListMembers).toHaveBeenNthCalledWith(1, 51, null);
    expect(mockListMembers).toHaveBeenNthCalledWith(2, 51, cursor);
  });

  it('drops an invalid cursor and draws only the first page', async () => {
    await expect(loadCommunityMembers(['not-a-cursor'])).resolves.toEqual({
      members: roster,
      nextCursor: null,
    });
    expect(mockListMembers).toHaveBeenCalledTimes(1);
  });

  it('hands out a cursor when the read returns one more row than the page', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => pagedMember(index));
    mockListMembers.mockResolvedValueOnce(rows);

    const result = await loadCommunityMembers();

    expect(result.members).toEqual(rows.slice(0, 50));
    expect(result.nextCursor).toBe(
      encodeMemberCursor({ createdAt: rows[49]!.created_at!, id: rows[49]!.id })
    );
  });
});

describe('loadCommunityMemberHandles', () => {
  it('still submits only published authors below the floor', async () => {
    mockPublishedAuthorIds.mockResolvedValue(['u-1']);

    await expect(loadCommunityMemberHandles()).resolves.toEqual(['ahmad', 'reem'].slice(0, 1));
  });

  it('submits every verified handle once three authors have published', async () => {
    mockPublishedAuthorIds.mockResolvedValue(['u-1', 'u-2', 'u-4']);

    await expect(loadCommunityMemberHandles()).resolves.toEqual(roster.map((row) => row.username));
  });
});
