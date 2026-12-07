import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetOptionalUser = vi.fn();
const mockCreateFollowsService = vi.fn();
const mockStatesFor = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/middleware/auth-guard', () => ({
  getOptionalUser: () => mockGetOptionalUser(),
}));

vi.mock('@/backend/config/community', () => ({
  recordCommunityPostView: vi.fn(),
  createPostEngagementService: vi.fn(),
}));

vi.mock('@/backend/loaders/community', () => ({
  isMemberCursor: vi.fn(),
  loadCommunityMember: vi.fn(),
  loadCommunityMemberPage: vi.fn(),
  loadCommunityPost: vi.fn(),
}));

vi.mock('@/backend/config/follows', () => ({
  createFollowsService: (...args: unknown[]) => mockCreateFollowsService(...args),
}));

import { listMemberFollowStates } from '@/backend/controllers/community';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOptionalUser.mockResolvedValue({ user: { id: 'viewer' }, client: null });
  mockCreateFollowsService.mockReturnValue({ statesFor: mockStatesFor });
  mockStatesFor.mockResolvedValue({ [A]: 'following', [B]: 'not_following' });
});

describe('listMemberFollowStates', () => {
  it('answers the visible roster’s states for the viewer, uncached', async () => {
    const result = await listMemberFollowStates([A, B]);

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: { success: true, states: { [A]: 'following', [B]: 'not_following' } },
        headers: expect.objectContaining({ 'Cache-Control': 'no-store' }),
      })
    );
    expect(mockStatesFor).toHaveBeenCalledWith('viewer', [A, B]);
  });

  it('answers an empty set for a guest without opening the follows service', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });

    const result = await listMemberFollowStates([A, B]);

    expect(result).toEqual(
      expect.objectContaining({ status: 200, body: { success: true, states: {} } })
    );
    expect(mockCreateFollowsService).not.toHaveBeenCalled();
  });

  it('refuses malformed or oversized id sets before any session read', async () => {
    const bad = await listMemberFollowStates(['not-a-uuid']);
    const oversized = await listMemberFollowStates(Array.from({ length: 51 }, () => A));

    expect(bad).toEqual(expect.objectContaining({ status: 400 }));
    expect(oversized).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockGetOptionalUser).not.toHaveBeenCalled();
  });

  it('answers the page-level sentence when the read fails', async () => {
    mockStatesFor.mockRejectedValue(new Error('db down'));

    const result = await listMemberFollowStates([A]);

    expect(result).toEqual(
      expect.objectContaining({
        status: 500,
        body: expect.objectContaining({ error: 'تعذَّر تحميل حالات المتابعة.' }),
      })
    );
  });
});
