import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetOptionalUser = vi.fn();
const mockStatesFor = vi.fn();
const mockLoadCommunityMemberPage = vi.fn();
const mockIsMemberCursor = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/middleware/auth-guard', () => ({
  getOptionalUser: () => mockGetOptionalUser(),
}));

vi.mock('@/backend/config/community', () => ({
  recordCommunityPostView: vi.fn(),
  createPostEngagementService: vi.fn(),
}));

vi.mock('@/backend/loaders/community', () => ({
  isMemberCursor: (...args: unknown[]) => mockIsMemberCursor(...args),
  loadCommunityMember: vi.fn(),
  loadCommunityMemberPage: (...args: unknown[]) => mockLoadCommunityMemberPage(...args),
  loadCommunityPost: vi.fn(),
}));

vi.mock('@/backend/config/follows', () => ({
  createFollowsService: () => ({ statesFor: mockStatesFor }),
}));

import { listMemberPage } from '@/backend/controllers/community';

const member = {
  id: 'u-1',
  username: 'ahmad',
  name: 'أحمد',
  avatar_url: null,
  bio: null,
  verified: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOptionalUser.mockResolvedValue({ user: { id: 'viewer' }, client: null });
  mockIsMemberCursor.mockReturnValue(true);
  mockStatesFor.mockResolvedValue({ 'u-1': 'following' });
  mockLoadCommunityMemberPage.mockResolvedValue({ members: [member], nextCursor: 'next' });
});

describe('listMemberPage', () => {
  it('answers the first roster page when no cursor is supplied', async () => {
    const result = await listMemberPage(null);

    expect(mockIsMemberCursor).not.toHaveBeenCalled();
    expect(mockLoadCommunityMemberPage).toHaveBeenCalledWith(null);
    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: {
          success: true,
          members: [member],
          nextCursor: 'next',
          states: { 'u-1': 'following' },
        },
        headers: expect.objectContaining({ 'Cache-Control': 'no-store' }),
      })
    );
  });

  it('validates a supplied cursor and returns the next page', async () => {
    mockIsMemberCursor.mockReturnValue(true);
    await listMemberPage('cursor-1');

    expect(mockIsMemberCursor).toHaveBeenCalledWith('cursor-1');
    expect(mockLoadCommunityMemberPage).toHaveBeenCalledWith('cursor-1');
  });

  it('refuses a malformed cursor without reading the loader', async () => {
    mockIsMemberCursor.mockReturnValue(false);
    const result = await listMemberPage('bad');

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockLoadCommunityMemberPage).not.toHaveBeenCalled();
  });
});
