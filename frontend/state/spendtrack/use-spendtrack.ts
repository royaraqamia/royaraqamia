import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { Budget, Category, Expense, RecurringExpense } from '@/shared/contracts/spendtrack';
import { SpendtrackLocalStore } from '@/frontend/api/spendtrack/local-store';
import { pullSpendtrackData } from '@/frontend/api/spendtrack/pull';
import { createSpendtrackHttpSyncTransport } from '@/frontend/api/spendtrack/sync-transport';
import { SpendtrackSyncEngine } from '@/frontend/api/spendtrack/sync-engine';
import { SyncEngine } from '@/frontend/shared/local-store/sync-engine';
import { subscribeToSyncHints, userSyncHints } from '@/frontend/api/sync-hints';
import {
  GUEST_IDENTITY,
  identityFromUser,
  identityUserId,
} from '@/frontend/shared/local-store/identity';
import {
  halveList,
  screenful,
  useSnapshot,
  useSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import {
  spendtrackStoreInitialState,
  spendtrackStoreReducer,
  type SpendtrackRows,
} from '@/frontend/state/spendtrack/use-spendtrack.reducer';
import { logger } from '@/frontend/shared/logger';
import { flushOutbox } from '@/frontend/shared/local-store/background-sync';
import { useRefreshState } from '@/frontend/shared/local-store/refresh-status';
import { requestPersistentStorageOnce } from '@/frontend/shared/persistent-storage';
import { markContent } from '@/frontend/shared/perf-marks';

/**
 * Tables whose changes mean this surface's data moved on another device
 * (ADR-0060). Published to Realtime by
 * `supabase/migrations/20261019120000_publish_owned_tables_for_realtime_hints.sql`.
 */
export const SYNC_HINT_TABLES = [
  'expenses',
  'categories',
  'budgets',
  'recurring_expenses',
] as const;

export interface SpendtrackSeed {
  categories: readonly Category[];
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  recurring: readonly RecurringExpense[];
  /** The paint namespace, which may be a remembered account with no session. */
  user: { id: string } | null;
  /** A live session: the only thing that authorizes a pull or an Outbox replay. */
  sessionUserId: string | null;
}

export interface SpendtrackStoreState {
  /** The store answered: writes and the sync engine are available. */
  ready: boolean;
  /** The rows below are renderable — the store's rows, or the last painted screen. */
  painted: boolean;
  online: boolean;
  isSignedIn: boolean;
  store: SpendtrackLocalStore | null;
  categories: Category[];
  expenses: Expense[];
  budgets: Budget[];
  recurring: RecurringExpense[];
  syncing: boolean;
  pending: number;
  failed: number;
  lastError: string | null;
  lastFailedType: string | null;
  retry: () => void;
  refresh: () => Promise<void>;
  /** Why the last pull from the account failed (#369), painted by the pill. */
  refreshError: string | null;
  /** Runs that pull again. */
  retryRefresh: () => void;
}

/** The surface's snapshot (#495): the rows the dashboard last painted. */
export const SPENDTRACK_SNAPSHOT_ROUTE = 'spendtrack';

interface SpendtrackSnapshot {
  categories: Category[];
  expenses: Expense[];
  budgets: Budget[];
  recurring: RecurringExpense[];
}

/** Whether the device holds anything the first frame is worth painting for. */
function hasRows(rows: SpendtrackRows): boolean {
  return (
    rows.categories.length > 0 ||
    rows.expenses.length > 0 ||
    rows.budgets.length > 0 ||
    rows.recurring.length > 0
  );
}

/** The byte budget's second pass over each list. */
function trimSpendtrack(data: SpendtrackSnapshot): SpendtrackSnapshot | null {
  const next: SpendtrackSnapshot = {
    categories: halveList(data.categories),
    expenses: halveList(data.expenses),
    budgets: halveList(data.budgets),
    recurring: halveList(data.recurring),
  };

  const empty = Object.values(next).every((rows) => rows.length === 0);
  return empty ? null : next;
}

/**
 * Opens the identity-scoped SpendTrack Local Store, seeds it once from the RSC
 * loader, then treats it as the source of truth the UI renders from. Writes go
 * to the store + Outbox; the Sync Engine (#166) replays them on reconnection.
 */
export function useSpendtrack(seed: SpendtrackSeed): SpendtrackStoreState {
  const [state, dispatch] = useReducer(
    spendtrackStoreReducer,
    undefined,
    spendtrackStoreInitialState
  );
  const { readyFor, store, online, rows, status } = state;
  const { categories, expenses, budgets, recurring } = rows;

  const storeRef = useRef<SpendtrackLocalStore | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  const {
    error: refreshError,
    run: runRefresh,
    retry: retryRefresh,
    clear: clearRefresh,
  } = useRefreshState();

  const identity = identityFromUser(seed.user);
  // The seed names the namespace to paint. A remembered account with no session
  // keeps its rows, but must not pull or replay (ADR-0031).
  const isSignedIn = seed.sessionUserId !== null;
  // The store is opened for the namespace, which can outlive its session; the
  // engine reads the live gate instead of the value it was created with.
  const signedInRef = useRef(isSignedIn);
  signedInRef.current = isSignedIn;
  const wasSignedIn = useRef(isSignedIn);
  const ready = readyFor === identity;

  // The last screen this identity painted (#495), read during render: the rows
  // are on this device already, and the store read is what used to make the
  // first frame empty.
  const snapshot = useSnapshot<SpendtrackSnapshot>(identity, SPENDTRACK_SNAPSHOT_ROUTE);

  const readRows = useCallback(async (store: SpendtrackLocalStore): Promise<SpendtrackRows> => {
    const data = await store.getLocalData();
    return {
      categories: data.categories
        .filter((row) => !row.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name)),
      expenses: data.expenses.filter((row) => !row.deletedAt),
      budgets: data.budgets.filter((row) => !row.deletedAt),
      recurring: data.recurring.filter((row) => !row.deletedAt),
    };
  }, []);

  const readIntoState = useCallback(
    async (store: SpendtrackLocalStore) => {
      dispatch({ type: 'rowsRead', rows: await readRows(store) });
    },
    [readRows]
  );

  /**
   * Reconciles the store with the server's incremental snapshot (LWW,
   * pending-aware), including tombstones, so edits and deletes made on another
   * device land here instead of the store silently diverging. The store only
   * advances its cursor past rows it actually applied (#313). Guests own no
   * server rows beyond the seeded defaults.
   *
   * Every wake-up path runs this — open, reconnect, focus and a Realtime hint —
   * so there is one reconciliation to reason about (ADR-0060).
   */
  const pullServer = useCallback(
    async (target: SpendtrackLocalStore) => {
      if (!isSignedIn) return;
      // The same pull the background tier runs (ADR-0060): this hook owns
      // *when*, `pullSpendtrackData` owns *how*. A failure is recorded rather
      // than logged and dropped, so the pill can say the read may be behind the
      // account (#369).
      await runRefresh(
        () => pullSpendtrackData(target),
        'Failed to reconcile SpendTrack data with the server'
      );
    },
    [isSignedIn, runRefresh]
  );

  /** Pulls from the server and repaints from the store. */
  const pull = useCallback(async () => {
    const target = storeRef.current;
    if (!target) return;
    await pullServer(target);
    await readIntoState(target);
  }, [pullServer, readIntoState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Another identity, another history: the previous reader's failed pull is
    // not this one's.
    clearRefresh();

    let cancelled = false;
    let opened: SpendtrackLocalStore | null = null;
    let engine: SyncEngine | null = null;

    SpendtrackLocalStore.open(identity)
      .then(async (store) => {
        opened = store;
        if (cancelled) return store.close();

        if (identity !== GUEST_IDENTITY) {
          const guest = await SpendtrackLocalStore.open(GUEST_IDENTITY);
          try {
            await store.claimFrom(guest);
          } catch (error) {
            logger.error('Failed to claim guest SpendTrack data', { error: String(error) });
          } finally {
            guest.close();
          }
        }
        if (cancelled) return store.close();

        await store.seedIfEmpty(seed);
        if (cancelled) return store.close();

        storeRef.current = store;
        const firstRows = await readRows(store);
        if (cancelled) return;
        // The device's rows paint first, and they are the launch's content
        // frame (#487, #1639): a returning device already holds them, and the
        // reconcile below is the refresh that follows the frame, not a gate in
        // front of it (ADR-0268). The bootstrap and its first rows land in one
        // transition, so the shell never paints a ready surface over an empty
        // store.
        const fromDevice = hasRows(firstRows);
        if (fromDevice) {
          dispatch({ type: 'hydrated', identity, store, rows: firstRows });
          markContent();
        }

        // Reconcile with the server on every open, the same way a hint or a
        // wake-up does.
        await pullServer(store);
        if (cancelled) return store.close();

        const rows = await readRows(store);
        if (cancelled) return;
        if (fromDevice) {
          dispatch({ type: 'rowsRead', rows });
        } else {
          dispatch({ type: 'hydrated', identity, store, rows });
          // A device with nothing to draw had its first pull as the frame, and
          // that is the paint this launch reports.
          markContent();
        }

        // A completed local write is itself a flush trigger while online, so a
        // change reaches the server promptly instead of waiting for a focus event.
        store.subscribeWrites(() => {
          requestPersistentStorageOnce();
          if (!cancelled) void readIntoState(store).catch(() => {});
          flushOutbox(engineRef.current);
        });

        engine = new SpendtrackSyncEngine({
          store,
          transport: createSpendtrackHttpSyncTransport(),
          isSignedIn: () => signedInRef.current,
          onStatus: (next) => dispatch({ type: 'statusChanged', status: next }),
        });
        engineRef.current = engine;
        engine.onSync(() => {
          void readIntoState(store);
        });

        void engine.flush();
      })
      .catch((error) => {
        logger.error('Failed to open SpendTrack Local Store', { error: String(error) });
      });

    return () => {
      cancelled = true;
      engine?.dispose();
      opened?.close();
      engineRef.current = null;
      storeRef.current = null;
      dispatch({ type: 'storeReleased' });
    };
    // The seed only fills an empty store on open; reopening on every seed change
    // would clobber local writes, so identity change is the only trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  // The guest's default categories are fetched behind the first paint (#493), so
  // they reach the store as a second, idempotent seed input: `seedIfEmpty` is a
  // no-op once the store holds rows, which makes this safe to run on every seed
  // change and invisible to a returning visitor.
  useEffect(() => {
    const target = storeRef.current;
    if (!target || seed.categories.length === 0) return undefined;

    let cancelled = false;
    void (async () => {
      await target.seedIfEmpty(seed);
      if (!cancelled) await readIntoState(target);
    })().catch(() => {
      // A seed that could not be written leaves the store empty, which is the
      // state it was already in; the next open tries again.
    });

    return () => {
      cancelled = true;
    };
  }, [seed, readIntoState]);

  useEffect(() => {
    if (!ready || !isSignedIn) return;
    const userId = identityUserId(identity);
    if (!userId) return;

    // Another device's write arrives as a hint and is answered by the same pull
    // the page runs on open, focus and reconnect (ADR-0060).
    return subscribeToSyncHints(userSyncHints(SYNC_HINT_TABLES, userId), () => void pull());
  }, [ready, isSignedIn, identity, pull]);

  // Re-authentication need not change the namespace: start the sync the open
  // effect skipped while there was no session (ADR-0031).
  useEffect(() => {
    if (isSignedIn && !wasSignedIn.current) {
      void pull();
      flushOutbox(engineRef.current);
    }
    wasSignedIn.current = isSignedIn;
  }, [isSignedIn, pull]);

  useEffect(() => {
    dispatch({
      type: 'onlineChanged',
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
    });

    const onOnline = () => {
      dispatch({ type: 'onlineChanged', online: true });
      void engineRef.current?.flush();
      void pull();
    };
    const onOffline = () => dispatch({ type: 'onlineChanged', online: false });
    // Coming back to the page reconciles with the server as well as flushing: a
    // change made on another device while this tab was hidden is exactly what
    // the hint subscription could not deliver.
    const onWake = () => {
      void engineRef.current?.flush();
      void pull();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [pull]);

  const refresh = useCallback(async () => {
    if (storeRef.current) await readIntoState(storeRef.current);
  }, [readIntoState]);

  const retry = useCallback(() => {
    void engineRef.current?.retry();
  }, []);

  // What the list paints with, and what it records (#495): the store's rows once
  // they have answered, the last painted screen before that. The seed is the
  // fallback rather than the state, because the state may still belong to the
  // identity this one replaced.
  const rendered = useMemo(
    () =>
      ready
        ? { categories, expenses, budgets, recurring }
        : {
            categories: [...(snapshot?.categories ?? seed.categories)],
            expenses: [...(snapshot?.expenses ?? seed.expenses)],
            budgets: [...(snapshot?.budgets ?? seed.budgets)],
            recurring: [...(snapshot?.recurring ?? seed.recurring)],
          },
    [ready, snapshot, seed, categories, expenses, budgets, recurring]
  );

  const recorded = useMemo(
    () =>
      ready
        ? {
            categories: screenful(categories),
            expenses: screenful(expenses),
            budgets: screenful(budgets),
            recurring: screenful(recurring),
          }
        : null,
    [ready, categories, expenses, budgets, recurring]
  );
  useSnapshotRecorder(identity, SPENDTRACK_SNAPSHOT_ROUTE, recorded, { trim: trimSpendtrack });

  return useMemo(
    () => ({
      // What the store itself answered. The rows below may also be the last
      // painted screen (#495); a write still needs the store, so `ready` stays
      // the store's own answer.
      ready,
      // Rows are renderable: the store answered, or the last screen stands in.
      painted: ready || snapshot !== null,
      online,
      isSignedIn,
      store,
      categories: rendered.categories,
      expenses: rendered.expenses,
      budgets: rendered.budgets,
      recurring: rendered.recurring,
      syncing: status.syncing,
      pending: status.pending,
      failed: status.failed,
      dead: status.dead,
      lastError: status.lastError,
      lastFailedType: status.lastFailedType,
      retry,
      refresh,
      refreshError,
      retryRefresh,
    }),
    [
      ready,
      snapshot,
      online,
      isSignedIn,
      store,
      rendered,
      status,
      retry,
      refresh,
      refreshError,
      retryRefresh,
    ]
  );
}
