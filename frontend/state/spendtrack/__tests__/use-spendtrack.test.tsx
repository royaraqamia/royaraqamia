import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// The reconcile pull hits the network on open; keep it local and empty.
vi.mock('@/frontend/api/spendtrack', () => ({
  getSyncSnapshot: vi.fn().mockResolvedValue({
    categories: [],
    expenses: [],
    budgets: [],
    recurring: [],
    cursor: null,
  }),
}));

/** When set, the transport's `send` parks on it, holding a flush open. */
let sendGate: Promise<void> | null = null;
const sentTypes: string[] = [];

/** The sources and hint callbacks the surface subscribed with (ADR-0060). */
let hintSources: unknown = null;
const hintCallbacks: Array<() => void> = [];

vi.mock('@/frontend/api/sync-hints', () => ({
  userSyncHints: (tables: readonly string[], userId: string) =>
    tables.map((table) => ({
      table,
      channel: `${table}_sync_hints`,
      filter: `user_id=eq.${userId}`,
    })),
  subscribeToSyncHints: (sources: unknown, onHint: () => void) => {
    hintSources = sources;
    hintCallbacks.push(onHint);
    return () => {
      const index = hintCallbacks.indexOf(onHint);
      if (index >= 0) hintCallbacks.splice(index, 1);
    };
  },
}));

// The launch mark is what #2428 is about: the test asserts when it fires.
vi.mock('@/frontend/shared/perf-marks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/frontend/shared/perf-marks')>()),
  markContent: vi.fn(),
}));

vi.mock('@/frontend/api/spendtrack/sync-transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/api/spendtrack/sync-transport')>();
  return {
    ...actual,
    createSpendtrackHttpSyncTransport: () => ({
      send: async (entry: { type: string }) => {
        sentTypes.push(entry.type);
        if (sendGate) await sendGate;
      },
    }),
  };
});

import { getSyncSnapshot } from '@/frontend/api/spendtrack';
import { SpendtrackLocalStore } from '@/frontend/api/spendtrack/local-store';
import { markContent } from '@/frontend/shared/perf-marks';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { useSpendtrack } from '@/frontend/state/spendtrack/use-spendtrack';

const SEED = {
  categories: [],
  expenses: [],
  budgets: [],
  recurring: [],
  user: { id: 'u-1' },
  sessionUserId: 'u-1',
} as const;

describe('useSpendtrack', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.mocked(getSyncSnapshot).mockReset();
    vi.mocked(getSyncSnapshot).mockResolvedValue({
      categories: [],
      expenses: [],
      budgets: [],
      recurring: [],
      cursor: null,
    });
    vi.mocked(markContent).mockClear();
    sendGate = null;
    sentTypes.length = 0;
    hintSources = null;
    hintCallbacks.length = 0;
  });

  it('keeps a remembered account read-only when its session is gone', async () => {
    const { result } = renderHook(() => useSpendtrack({ ...SEED, sessionUserId: null }));
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.isSignedIn).toBe(false);
    expect(getSyncSnapshot).not.toHaveBeenCalled();
    expect(hintSources).toBeNull();
    expect(sentTypes).toEqual([]);
  });

  // ADR-0060: a hint from another device runs the same incremental reconcile the
  // open, focus and reconnect paths run, so a second device's edit lands without
  // a reload.
  it('reconciles with the server when a Realtime hint says another device wrote', async () => {
    const snapshots = vi.mocked(getSyncSnapshot);

    const { result } = renderHook(() => useSpendtrack(SEED));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(hintCallbacks).toHaveLength(1));

    expect(hintSources).toEqual([
      { table: 'expenses', channel: 'expenses_sync_hints', filter: 'user_id=eq.u-1' },
      { table: 'categories', channel: 'categories_sync_hints', filter: 'user_id=eq.u-1' },
      { table: 'budgets', channel: 'budgets_sync_hints', filter: 'user_id=eq.u-1' },
      {
        table: 'recurring_expenses',
        channel: 'recurring_expenses_sync_hints',
        filter: 'user_id=eq.u-1',
      },
    ]);

    const pullsBefore = snapshots.mock.calls.length;
    await act(async () => {
      for (const hint of [...hintCallbacks]) hint();
    });

    await waitFor(() => expect(snapshots.mock.calls.length).toBe(pullsBefore + 1));
  });

  // The engine owns the channel now (#200); the hook's job is to dispose it.
  // Disposal is what stops a flush that lands after teardown from posting to a
  // closed channel — proven at the engine level in
  // `shared/local-store/__tests__/sync-engine.test.ts`.
  it('closes its broadcast channel when it unmounts', async () => {
    const closed: string[] = [];
    const originalClose = BroadcastChannel.prototype.close;
    BroadcastChannel.prototype.close = function (this: BroadcastChannel) {
      closed.push(this.name);
      return originalClose.call(this);
    };

    try {
      const { result, unmount } = renderHook(() => useSpendtrack(SEED));
      await waitFor(() => expect(result.current.ready).toBe(true));

      unmount();

      expect(closed).toContain('spendtrack-sync');
    } finally {
      BroadcastChannel.prototype.close = originalClose;
    }
  });

  // #204: the hook owns the store, so unmount closes it while the flush is
  // still parked inside `send`. The next store call must not reject on the
  // closed connection — the flush is cleanly abandoned and the intent stays
  // queued for the next mount to replay.
  it('abandons an in-flight flush without rejecting when it unmounts', async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);

    const seeded = await SpendtrackLocalStore.open(userIdentity('u-1'));
    await seeded.createCategory({ name: 'طعام', colorHex: '#ff0000' });

    let releaseSend: () => void = () => {};
    sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });

    try {
      const { result, unmount } = renderHook(() => useSpendtrack(SEED));
      await waitFor(() => expect(result.current.ready).toBe(true));
      // The flush has picked the intent up and is parked inside `send`.
      await waitFor(() => expect(sentTypes).toContain('category.create'));

      unmount();
      releaseSend();

      // Give a rejection raised by the post-unmount store calls a tick to surface.
      await new Promise((resolve) => setTimeout(resolve, 30));
    } finally {
      process.off('unhandledRejection', onRejection);
      seeded.close();
    }

    expect(rejections).toEqual([]);

    const store = await SpendtrackLocalStore.open(userIdentity('u-1'));
    expect(await store.getOutbox()).toHaveLength(1);
    store.close();
  });

  it('flushes a write made after mount without waiting for a focus event', async () => {
    const { result } = renderHook(() => useSpendtrack(SEED));
    await waitFor(() => expect(result.current.ready).toBe(true));

    const store = result.current.store;
    if (!store) throw new Error('SpendTrack Local Store is not ready');

    // Nothing is queued at mount, so the write itself is the only thing that can
    // send — no focus, online or visibility event is dispatched.
    await act(async () => {
      await store.createCategory({ name: 'طعام', colorHex: '#ff0000' });
    });

    await waitFor(() => expect(sentTypes).toContain('category.create'));
  });

  // #1639: the launch's content mark is owned rows painted from the Local Store
  // (#487), so a device that already holds rows must paint them and mark the
  // launch without waiting for the reconcile (ADR-0268).
  it('paints and marks the device’s rows before the server answers (#1639)', async () => {
    const seeded = await SpendtrackLocalStore.open(userIdentity('u-1'));
    await seeded.createCategory({ name: 'طعام', colorHex: '#ff0000' });
    seeded.close();

    // The reconcile never answers: the launch's content frame must not wait
    // for it.
    vi.mocked(getSyncSnapshot).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useSpendtrack(SEED));

    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() =>
      expect(result.current.categories).toEqual([expect.objectContaining({ name: 'طعام' })])
    );
    expect(markContent).toHaveBeenCalled();
  });

  // A device with nothing to draw keeps today's order: the first pull is the
  // frame, and it is the one the launch reports.
  it('waits for the first pull when the device has nothing to draw', async () => {
    vi.mocked(getSyncSnapshot).mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => useSpendtrack(SEED));

    await waitFor(() => expect(getSyncSnapshot).toHaveBeenCalled());
    expect(result.current.ready).toBe(false);
    expect(markContent).not.toHaveBeenCalled();
  });
});
