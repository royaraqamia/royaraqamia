import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeSyncCursor } from '@/backend/shared/sync-page';

const mockGetAuthUser = vi.fn();
const mockService = { getSyncSnapshot: vi.fn() };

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

vi.mock('@/backend/config/flashcards', () => ({
  createFlashcardsService: () => mockService,
  createPublicFlashcardsService: () => mockService,
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    meter: async (_subject: unknown, _action: string, run: () => Promise<unknown>) => run(),
    meterMany: async (_u: string, _a: string, run: () => Promise<unknown>) => run(),
    reserve: async () => 'event-1',
    release: async () => {},
    cap: vi.fn(),
    caps: async () => ({ plan: 'free', unlimited: false, caps: {} }),
    report: async () => ({ recorded: 0, alreadyRecorded: 0, refused: 0 }),
  }),
}));

import { syncFlashcards } from '@/backend/controllers/flashcards';

const PAGE = { decks: [], cards: [], cursor: 'v1.answer', hasMore: true };
const STAMP = '2026-12-01T08:00:00.123456+00:00';
const ID = '22222222-2222-7222-8222-000000000001';

describe('syncFlashcards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({ user: { id: 'u-1', email: 'a@b.com' }, supabase: {} });
    mockService.getSyncSnapshot.mockResolvedValue(PAGE);
  });

  it('hands the decoded page position to the service and returns its page', async () => {
    const token = encodeSyncCursor({ flashcards: { stamp: STAMP, id: ID } }) as string;

    const result = await syncFlashcards(new URLSearchParams({ since: token }));

    expect(result).toEqual(expect.objectContaining({ status: 200, body: PAGE }));
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', {
      since: null,
      positions: { flashcards: { stamp: STAMP, id: ID } },
    });
  });

  it('still accepts a pre-paging ISO cursor as the watermark', async () => {
    await syncFlashcards(new URLSearchParams({ since: '2026-12-01T07:30:00.000Z' }));

    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', {
      since: '2026-12-01T07:30:00.000Z',
      positions: {},
    });
  });

  it('asks for the first page when no cursor is sent', async () => {
    await syncFlashcards(new URLSearchParams());

    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', { since: null, positions: {} });
  });

  it('refuses an unparseable cursor before touching the store', async () => {
    const result = await syncFlashcards(new URLSearchParams({ since: 'not-a-date' }));

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, supabase: {} });

    const result = await syncFlashcards(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 401 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });
});
