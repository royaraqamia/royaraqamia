import { beforeEach, describe, expect, it, vi } from 'vitest';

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

vi.mock('@/backend/config/notes', () => ({
  createNotesService: () => mockService,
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

import { syncNotes } from '@/backend/controllers/notes';

describe('syncNotes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({ user: { id: 'u-1', email: 'a@b.com' }, supabase: {} });
    mockService.getSyncSnapshot.mockResolvedValue({
      notes: [],
      cursor: '2026-10-02T00:00:00.000Z',
    });
  });

  it('asks for the first page when no cursor is sent', async () => {
    const result = await syncNotes(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 200 }));
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', null);
  });

  it('passes the stored cursor through and echoes the new one', async () => {
    const result = await syncNotes(new URLSearchParams({ since: '2026-10-01T00:00:00.000Z' }));

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: { notes: [], cursor: '2026-10-02T00:00:00.000Z' },
      })
    );
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', '2026-10-01T00:00:00.000Z');
  });

  it('refuses an unparseable cursor before touching the store', async () => {
    const result = await syncNotes(new URLSearchParams({ since: 'not-a-date' }));

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('refuses a calendar date that does not exist', async () => {
    const result = await syncNotes(new URLSearchParams({ since: '2026-02-30T00:00:00.000Z' }));

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, supabase: {} });

    const result = await syncNotes(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 401 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });
});
