import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

/** The session the hook sees; a mutable user is how a sign-in is driven here. */
let sessionUser: { id: string } | null = null;

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: sessionUser, isLoading: false }),
}));

// The pull hits the network; it is stubbed down to the snapshot each test wants.
vi.mock('@/frontend/api/notes/pull', () => ({ pullNotesData: vi.fn() }));

// The launch mark is what #2428 is about: the test asserts when it fires.
vi.mock('@/frontend/shared/perf-marks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/frontend/shared/perf-marks')>()),
  markContent: vi.fn(),
}));

const hintCallbacks: Array<() => void> = [];

vi.mock('@/frontend/api/sync-hints', () => ({
  userSyncHints: (tables: readonly string[], userId: string) =>
    tables.map((table) => ({
      table,
      channel: `${table}_sync_hints`,
      filter: `user_id=eq.${userId}`,
    })),
  subscribeToSyncHints: (_sources: unknown, onHint: () => void) => {
    hintCallbacks.push(onHint);
    return () => {
      const index = hintCallbacks.indexOf(onHint);
      if (index >= 0) hintCallbacks.splice(index, 1);
    };
  },
}));

vi.mock('@/frontend/api/notes/sync-transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/api/notes/sync-transport')>();
  return {
    ...actual,
    createNotesHttpSyncTransport: () => ({ send: async () => undefined }),
  };
});

import { pullNotesData } from '@/frontend/api/notes/pull';
import { NotesLocalStore } from '@/frontend/api/notes/local-store';
import { markContent } from '@/frontend/shared/perf-marks';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { useNotes } from '@/frontend/state/notes/use-notes';

describe('useNotes', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    window.localStorage.clear();
    clearSnapshots();
    sessionUser = null;
    hintCallbacks.length = 0;
    vi.mocked(pullNotesData).mockReset();
    vi.mocked(pullNotesData).mockResolvedValue(0);
    vi.mocked(markContent).mockClear();
  });

  // #1639: the launch's content mark is owned rows painted from the Local Store
  // (#487), so a device that already holds notes must paint them and mark the
  // launch without waiting for the reconcile (ADR-0268).
  it('paints and marks the device’s notes before the server answers (#1639)', async () => {
    sessionUser = { id: 'u-1' };

    const seeded = await NotesLocalStore.open(userIdentity('u-1'));
    await seeded.createNote({ body: 'ملاحظة على هذا الجهاز' });
    seeded.close();

    // The reconcile never answers: the launch's content frame must not wait
    // for it.
    vi.mocked(pullNotesData).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useNotes());

    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() =>
      expect(result.current.notes).toEqual([
        expect.objectContaining({ body: 'ملاحظة على هذا الجهاز' }),
      ])
    );
    expect(markContent).toHaveBeenCalled();
  });

  // A device with nothing to draw keeps today's order: the first pull is the
  // frame, and it is the one the launch reports.
  it('waits for the first pull when the device has nothing to draw', async () => {
    sessionUser = { id: 'u-1' };
    vi.mocked(pullNotesData).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useNotes());

    await waitFor(() => expect(pullNotesData).toHaveBeenCalled());
    expect(result.current.ready).toBe(false);
    expect(markContent).not.toHaveBeenCalled();
  });
});
