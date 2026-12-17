'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { ShortenedLink } from '@/frontend/api/linksnap';
import {
  LinksnapLocalStore,
  linkStatus,
  type LinkCreateInput,
  type LinkRecord,
  type LinkUpdateInput,
} from '@/frontend/api/linksnap/local-store';
import { pullLinksnapData } from '@/frontend/api/linksnap/pull';
import { LinksnapSyncEngine } from '@/frontend/api/linksnap/sync-engine';
import { createLinksnapHttpSyncTransport } from '@/frontend/api/linksnap/sync-transport';
import { subscribeToSyncHints, userSyncHints } from '@/frontend/api/sync-hints';
import type { SyncEngine } from '@/frontend/shared/local-store/sync-engine';
import { useRefreshState } from '@/frontend/shared/local-store/refresh-status';
import {
  GUEST_IDENTITY,
  identityUserId,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  halveList,
  screenful,
  useSnapshot,
  useSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { logger } from '@/frontend/shared/logger';
import { flushOutbox } from '@/frontend/shared/local-store/background-sync';
import { requestPersistentStorageOnce } from '@/frontend/shared/persistent-storage';
import { beginTap, markContent } from '@/frontend/shared/perf-marks';
import {
  linksnapStoreInitialState,
  linksnapStoreReducer,
} from '@/frontend/state/linksnap/use-linksnap.reducer';

/**
 * Tables whose changes mean this surface's data moved on another device
 * (ADR-0060). Published to Realtime by
 * `supabase/migrations/20261019120000_publish_owned_tables_for_realtime_hints.sql`.
 */
export const SYNC_HINT_TABLES = ['short_links'] as const;

export interface LinksnapStoreState {
  ready: boolean;
  /**
   * The store read for this identity answered and the mount's pull settled:
   * rows may be empty, and that empty value is now an answer rather than the
   * initial state (#2619, ADR-0280 decision 5).
   */
  answered: boolean;
  loading: boolean;
  online: boolean;
  isSignedIn: boolean;
  store: LinksnapLocalStore | null;
  links: ShortenedLink[];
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
  createLink: (input: LinkCreateInput) => Promise<ShortenedLink>;
  updateLink: (clientId: string, input: LinkUpdateInput) => Promise<ShortenedLink>;
  deleteLink: (clientId: string) => Promise<void>;
  restoreLink: (clientId: string) => Promise<ShortenedLink>;
}

/** The surface's snapshot (#495): the links the dashboard last painted. */
export const LINKSNAP_SNAPSHOT_ROUTE = 'linksnap';

interface LinksnapSnapshot {
  links: ShortenedLink[];
}

/** The byte budget's second pass over the list. */
function trimLinksnap(data: LinksnapSnapshot): LinksnapSnapshot | null {
  const links = halveList(data.links);
  return links.length === 0 ? null : { links };
}

function recordToLink(row: LinkRecord): ShortenedLink {
  return {
    clientId: row.clientId,
    code: row.code,
    originalUrl: row.originalUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    isBlocked: row.isBlocked,
    expiresAt: row.expiresAt,
    status: linkStatus(row.isBlocked, row.expiresAt),
    passwordProtected: row.passwordProtected,
  };
}

/**
 * Opens the identity-scoped LinkSnap Local Store, seeds/merges it from the
 * server, then treats it as the source of truth the UI renders from. Writes go
 * to the store + Outbox; the Sync Engine replays them on reconnection (ADR-0027
 * / ADR-0029, ticket #167).
 */
export function useLinksnap({ identity }: { identity: LocalIdentity }): LinksnapStoreState {
  /**
   * The identity whose rows the store read answered, or `null` before the first
   * read. Tagged rather than a boolean so an identity change cannot paint the
   * previous account's links while the new store opens.
   *
   * Hydration-safe: the server (Node exposes a partial `navigator`) and the
   * first client render must agree, so the reducer starts "online" and an
   * effect reads the real value.
   */
  const [state, dispatch] = useReducer(linksnapStoreReducer, undefined, linksnapStoreInitialState);
  const { readyFor, loading, store, online, links, status } = state;

  const storeRef = useRef<LinksnapLocalStore | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  // `refresh` below is this surface's "repaint from the store"; the pull's own
  // failure is tracked separately so the two cannot be confused.
  const {
    error: refreshError,
    run: runRefresh,
    retry: retryRefresh,
    clear: clearRefresh,
  } = useRefreshState();

  const isSignedIn = identity !== GUEST_IDENTITY;
  const ready = readyFor === identity;

  // The last screen this identity painted (#495), read during render: the store
  // read below is what used to make the first frame an empty list.
  const snapshot = useSnapshot<LinksnapSnapshot>(identity, LINKSNAP_SNAPSHOT_ROUTE);

  const readIntoState = useCallback(async (store: LinksnapLocalStore) => {
    const rows = await store.getLinks();
    dispatch({ type: 'linksRead', links: rows.map(recordToLink) });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Another identity, another history: the previous reader's failed pull is
    // not this one's.
    clearRefresh();

    let cancelled = false;
    let opened: LinksnapLocalStore | null = null;
    let engine: SyncEngine | null = null;

    LinksnapLocalStore.open(identity)
      .then(async (store) => {
        opened = store;
        if (cancelled) return store.close();

        if (identity !== GUEST_IDENTITY) {
          const guest = await LinksnapLocalStore.open(GUEST_IDENTITY);
          try {
            await store.claimFrom(guest);
          } catch (error) {
            logger.error('Failed to claim guest LinkSnap data', { error: String(error) });
          } finally {
            guest.close();
          }
        }
        if (cancelled) return store.close();

        storeRef.current = store;
        await readIntoState(store);
        if (cancelled) return;
        dispatch({ type: 'opened', store, identity });
        // The launch's content mark: owned rows painted from the Local Store (#487).
        markContent();

        // A completed local write is itself a flush trigger while online, so a
        // change reaches the server promptly instead of waiting for a focus event.
        store.subscribeWrites(() => {
          requestPersistentStorageOnce();
          if (!cancelled) void readIntoState(store).catch(() => {});
          flushOutbox(engineRef.current);
        });

        engine = new LinksnapSyncEngine({
          store,
          transport: createLinksnapHttpSyncTransport(),
          isSignedIn: () => isSignedIn,
          onStatus: (next) => dispatch({ type: 'syncStatus', status: next }),
        });
        engineRef.current = engine;
        engine.onSync(() => {
          void readIntoState(store);
        });

        void engine.flush();
      })
      .catch((error) => {
        logger.error('Failed to open LinkSnap Local Store', { error: String(error) });
        if (!cancelled) dispatch({ type: 'loadFinished' });
      });

    return () => {
      cancelled = true;
      engine?.dispose();
      opened?.close();
      engineRef.current = null;
      storeRef.current = null;
      dispatch({ type: 'closed' });
    };
    // The identity change is the only trigger: reopening on every token refresh
    // would clobber local writes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  /** Pulls the server's links and merges them into the store (background refresh). */
  const pull = useCallback(async () => {
    const store = storeRef.current;
    if (!store || !isSignedIn) {
      dispatch({ type: 'loadFinished' });
      return;
    }
    try {
      // A rejection is recorded rather than logged and dropped, so the pill can
      // say the list may be behind the account (#369).
      await runRefresh(
        () => pullLinksnapData(store),
        'Failed to refresh LinkSnap links from the server'
      );
    } finally {
      if (storeRef.current === store) dispatch({ type: 'loadFinished' });
    }
  }, [isSignedIn, runRefresh]);

  useEffect(() => {
    if (!ready) return;
    void pull();
  }, [ready, pull]);

  useEffect(() => {
    if (!ready || !isSignedIn) return;
    const userId = identityUserId(identity);
    if (!userId) return;

    // Another device's write arrives as a hint and is answered by the same pull
    // the page runs on open, focus and reconnect (ADR-0060).
    return subscribeToSyncHints(userSyncHints(SYNC_HINT_TABLES, userId), () => void pull());
  }, [ready, isSignedIn, identity, pull]);

  useEffect(() => {
    dispatch({
      type: 'connectionChanged',
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
    });

    const onOnline = () => {
      dispatch({ type: 'connectionChanged', online: true });
      void engineRef.current?.flush();
      void pull();
    };
    const onOffline = () => dispatch({ type: 'connectionChanged', online: false });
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
    await pull();
  }, [readIntoState, pull]);

  const retry = useCallback(() => {
    void engineRef.current?.retry();
  }, []);

  const createLink = useCallback(async (input: LinkCreateInput): Promise<ShortenedLink> => {
    const store = storeRef.current;
    if (!store) throw new Error('LinkSnap Local Store is not ready');
    // Tap → paint (#487): the write's subscriber repaints the list, so the frame
    // after the write settles is the one the user waited for.
    const painted = beginTap();
    try {
      return recordToLink(await store.createLink(input));
    } finally {
      painted();
    }
  }, []);

  const updateLink = useCallback(
    async (clientId: string, input: LinkUpdateInput): Promise<ShortenedLink> => {
      const store = storeRef.current;
      if (!store) throw new Error('LinkSnap Local Store is not ready');
      return recordToLink(await store.updateLink(clientId, input));
    },
    []
  );

  const deleteLink = useCallback(async (clientId: string): Promise<void> => {
    const store = storeRef.current;
    if (!store) throw new Error('LinkSnap Local Store is not ready');
    await store.deleteLink(clientId);
  }, []);

  const restoreLink = useCallback(async (clientId: string): Promise<ShortenedLink> => {
    const store = storeRef.current;
    if (!store) throw new Error('LinkSnap Local Store is not ready');
    return recordToLink(await store.restoreLink(clientId));
  }, []);

  // What the list paints with, and what it records (#495): the store's rows once
  // they have answered, the last painted screen before that. The empty list is
  // the fallback rather than the state, which may belong to an identity this one
  // replaced.
  const renderedLinks = useMemo(
    () => (ready ? links : (snapshot?.links ?? [])),
    [ready, links, snapshot]
  );

  const recorded = useMemo(() => (ready ? { links: screenful(links) } : null), [ready, links]);
  useSnapshotRecorder(identity, LINKSNAP_SNAPSHOT_ROUTE, recorded, { trim: trimLinksnap });

  return useMemo(
    () => ({
      ready,
      answered: ready && !loading,
      // The skeleton is for "nothing painted yet": a snapshot is a painted list,
      // so it replaces the wait rather than sitting behind it.
      loading: ready ? loading : snapshot === null,
      online,
      isSignedIn,
      store,
      links: renderedLinks,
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
      createLink,
      updateLink,
      deleteLink,
      restoreLink,
    }),
    [
      ready,
      loading,
      snapshot,
      online,
      isSignedIn,
      store,
      renderedLinks,
      status,
      retry,
      refresh,
      refreshError,
      retryRefresh,
      createLink,
      updateLink,
      deleteLink,
      restoreLink,
    ]
  );
}
