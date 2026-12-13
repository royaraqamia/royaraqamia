import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadCommunityMember: vi.fn(),
  countsOf: vi.fn(),
  resolveSession: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock('@/backend/loaders/community', () => ({
  loadCommunityMember: (...args: unknown[]) => mocks.loadCommunityMember(...args),
}));

vi.mock('@/backend/config/follows', () => ({
  createFollowsService: () => ({ countsOf: mocks.countsOf }),
}));

vi.mock('@/backend/config/identity', () => ({
  identity: { resolveSession: (...args: unknown[]) => mocks.resolveSession(...args) },
}));

vi.mock('next/navigation', () => ({ notFound: () => mocks.notFound() }));

import MemberProfilePage, * as pageModule from '@/app/u/[username]/page';

const MEMBER = {
  id: 'm-1',
  username: 'sara',
  name: 'سارة',
  avatar_url: null,
  bio: null,
  last_seen_at: null,
  gender: null,
  verified: true,
  is_hidden: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadCommunityMember.mockResolvedValue({ member: MEMBER, posts: [] });
  mocks.countsOf.mockResolvedValue({ followers: 2, following: 3 });
});

/**
 * #2403: the profile's document used to be rendered for one viewer, so every
 * visit paid for an RSC render (`unstable_dynamicStaleTime = 0`, ADR-0255).
 * It is the same bytes for everyone now: the public half is the document and
 * the reader's half is read on the device.
 */
describe('member profile document', () => {
  it('reads no session and no viewer state while rendering', async () => {
    await MemberProfilePage({ params: Promise.resolve({ username: 'sara' }) });

    expect(mocks.resolveSession).not.toHaveBeenCalled();
    expect(mocks.loadCommunityMember).toHaveBeenCalledWith('sara');
    // The two numbers are public and stay in the document; the standing is not
    // rendered here at all, so nothing about the viewer is read.
    expect(mocks.countsOf).toHaveBeenCalledWith('m-1');
  });

  it('does not opt out of the client route cache any more', () => {
    expect('unstable_dynamicStaleTime' in pageModule).toBe(false);
    expect(pageModule.dynamic).toBe('force-dynamic');
  });
});
