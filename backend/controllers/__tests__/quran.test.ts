import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetAuthUser = vi.fn();
const mockCap = vi.fn();
const mockService = {
  getSyncSnapshot: vi.fn(),
  getBookmark: vi.fn(),
  saveReadingPosition: vi.fn(),
  setBookmark: vi.fn(),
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

vi.mock('@/backend/config/quran', () => ({
  createQuranSyncService: () => mockService,
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    meter: async (_subject: unknown, _action: string, run: () => Promise<unknown>) => run(),
    meterMany: async (_u: string, _a: string, _c: number, run: () => Promise<unknown>) => run(),
    reserve: async () => 'event-1',
    release: async () => {},
    cap: mockCap,
    caps: async () => ({ plan: 'free', unlimited: false, caps: {} }),
    report: async () => ({ recorded: 0, alreadyRecorded: 0, refused: 0 }),
  }),
}));

import { RepositoryError } from '@/backend/shared/repository-error';
import { OwnedItemCapReachedError } from '@/backend/services/plans/usage-service';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  saveQuranBookmark,
  saveQuranReadingPosition,
  syncQuran,
} from '@/backend/controllers/quran';
import { unauthorized } from '@/backend/transport/refusal';

const CLIENT_ID = '11111111-1111-7111-8111-111111111111';

function bookmark(deletedAt: string | null = null) {
  return {
    clientId: CLIENT_ID,
    surah: 2,
    ayah: 255,
    createdAt: '2026-10-05T00:00:00.000Z',
    updatedAt: '2026-10-05T00:00:00.000Z',
    deletedAt,
  };
}

function atTheCap() {
  return new OwnedItemCapReachedError(OWNED_ITEMS.quranBookmarks, 5, 5);
}

describe('quran controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'a@b.com' },
      supabase: {},
    });
    mockService.getSyncSnapshot.mockResolvedValue({ position: null, bookmarks: [], cursor: null });
    mockService.getBookmark.mockResolvedValue(null);
    mockService.saveReadingPosition.mockResolvedValue(undefined);
    mockService.setBookmark.mockResolvedValue(undefined);
    mockCap.mockResolvedValue(undefined);
  });

  it('answers 401 without a session, so reading stays anonymous', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, supabase: {} });

    const result = await syncQuran(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 401, body: unauthorized().body }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('asks for the first page when no cursor is sent', async () => {
    const result = await syncQuran(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 200 }));
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', null);
  });

  it('refuses an unparseable cursor before touching the store', async () => {
    const result = await syncQuran(new URLSearchParams({ since: 'not-a-date' }));

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('passes the device cursor through and returns the snapshot', async () => {
    const snapshot = {
      position: { surah: 2, ayah: 5, updatedAt: '2026-10-05T00:00:00.000Z' },
      bookmarks: [],
      cursor: '2026-10-05T00:00:01.000Z',
    };
    mockService.getSyncSnapshot.mockResolvedValue(snapshot);

    const result = await syncQuran(new URLSearchParams({ since: '2026-10-01T00:00:00.000Z' }));

    expect(result).toEqual(expect.objectContaining({ status: 200, body: snapshot }));
    expect(result).toMatchObject({ headers: { 'Cache-Control': 'no-store' } });
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', '2026-10-01T00:00:00.000Z');
  });

  it('scopes a position write to the session user and carries its write metadata', async () => {
    const result = await saveQuranReadingPosition({
      surah: 2,
      ayah: 5,
      clientId: CLIENT_ID,
      updatedAt: '2026-10-05T00:00:00.000Z',
    });

    expect(result).toEqual(expect.objectContaining({ status: 200, body: { success: true } }));
    expect(mockService.saveReadingPosition).toHaveBeenCalledWith(
      'u-1',
      { surah: 2, ayah: 5 },
      { clientId: CLIENT_ID, updatedAt: '2026-10-05T00:00:00.000Z' }
    );
  });

  it('carries a bookmark tombstone as a tombstone, not as an absent field', async () => {
    await saveQuranBookmark({
      surah: 2,
      ayah: 255,
      deletedAt: '2026-10-06T00:00:00.000Z',
      clientId: CLIENT_ID,
      updatedAt: '2026-10-06T00:00:00.000Z',
    });

    expect(mockService.setBookmark).toHaveBeenCalledWith(
      'u-1',
      { surah: 2, ayah: 255, deletedAt: '2026-10-06T00:00:00.000Z' },
      { clientId: CLIENT_ID, updatedAt: '2026-10-06T00:00:00.000Z' }
    );
  });

  it('marks an Ayah when the write carries no tombstone at all', async () => {
    await saveQuranBookmark({ surah: 2, ayah: 255, clientId: CLIENT_ID });

    expect(mockService.setBookmark).toHaveBeenCalledWith(
      'u-1',
      { surah: 2, ayah: 255, deletedAt: null },
      { clientId: CLIENT_ID, updatedAt: undefined }
    );
  });

  it('lets a mark on a live Bookmark through at the cap', async () => {
    mockService.getBookmark.mockResolvedValue(bookmark(null));
    mockCap.mockRejectedValue(atTheCap());

    const result = await saveQuranBookmark({ surah: 2, ayah: 255, clientId: CLIENT_ID });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockCap).not.toHaveBeenCalled();
    expect(mockService.setBookmark).toHaveBeenCalled();
  });

  it('refuses a new mark at the cap', async () => {
    mockCap.mockRejectedValue(atTheCap());

    const result = await saveQuranBookmark({ surah: 2, ayah: 255, clientId: CLIENT_ID });

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockService.setBookmark).not.toHaveBeenCalled();
  });

  it('refuses a mark that revives a tombstone at the cap', async () => {
    mockService.getBookmark.mockResolvedValue(bookmark('2026-10-06T00:00:00.000Z'));
    mockCap.mockRejectedValue(atTheCap());

    const result = await saveQuranBookmark({ surah: 2, ayah: 255, clientId: CLIENT_ID });

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockService.setBookmark).not.toHaveBeenCalled();
  });

  it('always lets an unmark through, even at the cap', async () => {
    mockCap.mockRejectedValue(atTheCap());

    const result = await saveQuranBookmark({
      surah: 2,
      ayah: 255,
      deletedAt: '2026-10-06T00:00:00.000Z',
      clientId: CLIENT_ID,
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockCap).not.toHaveBeenCalled();
    expect(mockService.getBookmark).not.toHaveBeenCalled();
    expect(mockService.setBookmark).toHaveBeenCalled();
  });

  it('answers 500 for a data-access failure, so the Outbox retries instead of failing it', async () => {
    mockService.setBookmark.mockRejectedValue(
      new RepositoryError('setBookmark', new Error('connection reset'))
    );

    const result = await saveQuranBookmark({ surah: 2, ayah: 255, clientId: CLIENT_ID });

    expect(result).toEqual(expect.objectContaining({ status: 500 }));
  });
});
