import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetOptionalUser = vi.fn();
const mockLoadCommunityPresence = vi.fn();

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
  loadCommunityPresence: (...args: unknown[]) => mockLoadCommunityPresence(...args),
}));

vi.mock('@/backend/config/follows', () => ({
  createFollowsService: vi.fn(),
}));

import { listMemberPresence } from '@/backend/controllers/community';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SEEN_AT = '2026-12-10T09:00:00.000Z';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOptionalUser.mockResolvedValue({ user: { id: 'viewer' }, client: null });
  mockLoadCommunityPresence.mockResolvedValue({ [A]: SEEN_AT });
});

describe('listMemberPresence', () => {
  it('answers the visible page’s online members for the viewer, uncached', async () => {
    const result = await listMemberPresence([A, B]);

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: { success: true, online: { [A]: SEEN_AT } },
        headers: expect.objectContaining({ 'Cache-Control': 'no-store' }),
      })
    );
    expect(mockLoadCommunityPresence).toHaveBeenCalledWith([A, B]);
  });

  it('answers an empty set for a guest without opening the read', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });

    const result = await listMemberPresence([A, B]);

    expect(result).toEqual(
      expect.objectContaining({ status: 200, body: { success: true, online: {} } })
    );
    expect(mockLoadCommunityPresence).not.toHaveBeenCalled();
  });

  it('refuses malformed or oversized id sets before any session read', async () => {
    const bad = await listMemberPresence(['not-a-uuid']);
    const oversized = await listMemberPresence(Array.from({ length: 51 }, () => A));

    expect(bad).toEqual(expect.objectContaining({ status: 400 }));
    expect(oversized).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockGetOptionalUser).not.toHaveBeenCalled();
  });

  it('answers the page-level sentence when the read fails', async () => {
    mockLoadCommunityPresence.mockRejectedValue(new Error('db down'));

    const result = await listMemberPresence([A]);

    expect(result).toEqual(
      expect.objectContaining({
        status: 500,
        body: expect.objectContaining({ error: 'تعذَّر تحميل حالة الأعضاء.' }),
      })
    );
  });
});
