import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

/** The session the hook sees; a mutable user is how a sign-in is driven here. */
let sessionUser: { id: string } | null = null;

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: sessionUser, isLoading: false }),
}));

// The pull walks the network; it is stubbed down to the snapshot each test wants.
vi.mock('@/frontend/api/flashcards/pull', () => ({ pullFlashcardsData: vi.fn() }));

// The launch mark is what #2428 is about: the test asserts when it fires.
vi.mock('@/frontend/shared/perf-marks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/frontend/shared/perf-marks')>()),
  markContent: vi.fn(),
}));

vi.mock('@/frontend/api/flashcards/sync-transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/api/flashcards/sync-transport')>();
  return {
    ...actual,
    createFlashcardsHttpSyncTransport: () => ({ send: async () => undefined }),
  };
});

import { pullFlashcardsData } from '@/frontend/api/flashcards/pull';
import { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { markContent } from '@/frontend/shared/perf-marks';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';

describe('useFlashcards', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    window.localStorage.clear();
    clearSnapshots();
    sessionUser = null;
    vi.mocked(pullFlashcardsData).mockReset();
    vi.mocked(pullFlashcardsData).mockResolvedValue(0);
    vi.mocked(markContent).mockClear();
  });

  // #1639: the launch's content mark is owned rows painted from the Local Store
  // (#487), so a device that already holds decks must paint them and mark the
  // launch without waiting for the reconcile (ADR-0268).
  it('paints and marks the device’s decks before the server answers (#1639)', async () => {
    sessionUser = { id: 'u-1' };

    const seeded = await FlashcardsLocalStore.open(userIdentity('u-1'));
    await seeded.createDeck({ title: 'مجموعة على هذا الجهاز' });
    seeded.close();

    // The reconcile never answers: the launch's content frame must not wait
    // for it.
    vi.mocked(pullFlashcardsData).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useFlashcards());

    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() =>
      expect(result.current.decks).toEqual([
        expect.objectContaining({ title: 'مجموعة على هذا الجهاز' }),
      ])
    );
    expect(markContent).toHaveBeenCalled();
  });

  // A device with nothing to draw keeps today's order: the first pull is the
  // frame, and it is the one the launch reports.
  it('waits for the first pull when the device has nothing to draw', async () => {
    sessionUser = { id: 'u-1' };
    vi.mocked(pullFlashcardsData).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useFlashcards());

    await waitFor(() => expect(pullFlashcardsData).toHaveBeenCalled());
    expect(result.current.ready).toBe(false);
    expect(markContent).not.toHaveBeenCalled();
  });
});
