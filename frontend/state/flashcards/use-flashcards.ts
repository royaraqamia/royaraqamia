import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { FlashcardDeck } from '@/shared/contracts/flashcards';
import { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { pullFlashcardsData } from '@/frontend/api/flashcards/pull';
import { FlashcardsSyncEngine } from '@/frontend/api/flashcards/sync-engine';
import { createFlashcardsHttpSyncTransport } from '@/frontend/api/flashcards/sync-transport';
import type { SyncStatus } from '@/frontend/shared/local-store/sync-engine';
import { GUEST_IDENTITY, type LocalIdentity } from '@/frontend/shared/local-store/identity';
import { logger } from '@/frontend/shared/logger';
import { flushOutbox } from '@/frontend/shared/local-store/background-sync';
import { useRefreshState } from '@/frontend/shared/local-store/refresh-status';
import {
  screenful,
  useSnapshot,
  useSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { requestPersistentStorageOnce } from '@/frontend/shared/persistent-storage';
import { markContent } from '@/frontend/shared/perf-marks';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';

/** The rows this identity last painted (#495). */
export const FLASHCARDS_SNAPSHOT_ROUTE = 'flashcards';

interface FlashcardsSnapshot {
  decks: FlashcardDeck[];
}

function trimFlashcardsSnapshot(data: FlashcardsSnapshot): FlashcardsSnapshot | null {
  const decks = screenful(data.decks);
  return decks.length === 0 ? null : { decks };
}

export interface FlashcardsStoreState {
  /** The store answered: writes and the sync engine are available. */
  ready: boolean;
  online: boolean;
  isSignedIn: boolean;
  store: FlashcardsLocalStore | null;
  decks: FlashcardDeck[];
  /** Bumped on every local write and every completed pull, so a page re-reads. */
  revision: number;
  syncing: boolean;
  pending: number;
  failed: number;
  lastError: string | null;
  lastFailedType: string | null;
  retry: () => void;
  refresh: () => Promise<void>;
  /** Reconcile with the server now — what an import on the server needs to be seen. */
  pull: () => Promise<void>;
  /** Rows are renderable: the store answered, or the last painted screen stands in. */
  painted: boolean;
  refreshError: string | null;
  retryRefresh: () => void;
}

const EMPTY_STATUS: SyncStatus = {
  syncing: false,
  pending: 0,
  failed: 0,
  dead: 0,
  lastError: null,
  lastFailedType: null,
};

/**
 * Opens the identity-scoped Flashcards Local Store and treats it as the source
 * of truth the UI renders from (ADR-0259).
 *
 * Writes go to the store and the Outbox; the Sync Engine replays them, and the
 * pull reconciles what other devices wrote. No server loader seeds it: a deck
 * only ever comes from the device or from the pull.
 */
export function useFlashcards(): FlashcardsStoreState {
  const [readyFor, setReadyFor] = useState<LocalIdentity | null>(null);
  const [store, setStore] = useState<FlashcardsLocalStore | null>(null);
  const [online, setOnline] = useState(true);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<SyncStatus>(EMPTY_STATUS);

  const storeRef = useRef<FlashcardsLocalStore | null>(null);
  const engineRef = useRef<FlashcardsSyncEngine | null>(null);
  const {
    error: refreshError,
    run: runRefresh,
    retry: retryRefresh,
    clear: clearRefresh,
  } = useRefreshState();

  const { identity, hasSession, isLoading } = useLocalIdentity();
  const isSignedIn = hasSession;
  const signedInRef = useRef(isSignedIn);
  signedInRef.current = isSignedIn;
  const wasSignedIn = useRef(isSignedIn);
  const ready = readyFor === identity;
  const snapshot = useSnapshot<FlashcardsSnapshot>(identity, FLASHCARDS_SNAPSHOT_ROUTE);

  const readIntoState = useCallback(async (target: FlashcardsLocalStore): Promise<boolean> => {
    const written = await target.getDecks();
    setDecks(written);
    return written.length > 0;
  }, []);

  const pullServer = useCallback(
    async (target: FlashcardsLocalStore) => {
      if (!isSignedIn) return;
      await runRefresh(() => pullFlashcardsData(target), 'Failed to reconcile flashcards');
    },
    [isSignedIn, runRefresh]
  );

  const pull = useCallback(async () => {
    const target = storeRef.current;
    if (!target) return;
    await pullServer(target);
    await readIntoState(target);
    setRevision((value) => value + 1);
  }, [pullServer, readIntoState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    clearRefresh();

    let cancelled = false;
    let opened: FlashcardsLocalStore | null = null;
    let engine: FlashcardsSyncEngine | null = null;

    FlashcardsLocalStore.open(identity)
      .then(async (next) => {
        opened = next;
        if (cancelled) return next.close();

        if (identity !== GUEST_IDENTITY) {
          const guest = await FlashcardsLocalStore.open(GUEST_IDENTITY);
          try {
            await next.claimFrom(guest);
          } catch (error) {
            logger.error('Failed to claim guest flashcards', { error: String(error) });
          } finally {
            guest.close();
          }
        }
        if (cancelled) return next.close();

        storeRef.current = next;
        // The device's decks paint first, and they are the launch's content
        // frame (#487, #1639): a returning device already holds them, and the
        // reconcile below is the refresh that follows the frame, not a gate in
        // front of it (ADR-0268).
        const fromDevice = await readIntoState(next);
        if (cancelled) return;
        if (fromDevice) {
          setStore(next);
          setReadyFor(identity);
          markContent();
        }

        // Reconcile with the server on every open, the same way a hint or a
        // wake-up does.
        await pullServer(next);
        if (cancelled) return next.close();

        await readIntoState(next);
        if (cancelled) return;
        if (!fromDevice) {
          setStore(next);
          setReadyFor(identity);
          // A device with nothing to draw had its first pull as the frame, and
          // that is the paint this launch reports.
          markContent();
        }

        next.subscribeWrites(() => {
          requestPersistentStorageOnce();
          if (cancelled) return;
          setRevision((value) => value + 1);
          void readIntoState(next).catch(() => {});
          flushOutbox(engineRef.current);
        });

        engine = new FlashcardsSyncEngine({
          store: next,
          transport: createFlashcardsHttpSyncTransport(),
          isSignedIn: () => signedInRef.current,
          onStatus: (syncStatus) => setStatus(syncStatus),
        });
        engineRef.current = engine;
        engine.onSync(() => {
          setRevision((value) => value + 1);
          void readIntoState(next);
        });

        void engine.flush();
      })
      .catch((error) => {
        logger.error('Failed to open Flashcards Local Store', { error: String(error) });
      });

    return () => {
      cancelled = true;
      engine?.dispose();
      opened?.close();
      engineRef.current = null;
      storeRef.current = null;
      setStore(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  useEffect(() => {
    if (isSignedIn && !wasSignedIn.current) {
      void pull();
      flushOutbox(engineRef.current);
    }
    wasSignedIn.current = isSignedIn;
  }, [isSignedIn, pull]);

  useEffect(() => {
    if (isLoading) return;
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);

    const onOnline = () => {
      setOnline(true);
      void engineRef.current?.flush();
      void pull();
    };
    const onOffline = () => setOnline(false);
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
  }, [isLoading, pull]);

  const refresh = useCallback(async () => {
    if (storeRef.current) await readIntoState(storeRef.current);
  }, [readIntoState]);

  const retry = useCallback(() => {
    void engineRef.current?.retry();
  }, []);

  const rendered = useMemo(
    () => (ready ? decks : (snapshot?.decks ?? [])),
    [ready, decks, snapshot]
  );
  const recorded = useMemo(
    () => (ready ? { decks: screenful(decks) as FlashcardDeck[] } : null),
    [ready, decks]
  );
  useSnapshotRecorder(identity, FLASHCARDS_SNAPSHOT_ROUTE, recorded, {
    trim: trimFlashcardsSnapshot,
  });

  return useMemo(
    () => ({
      ready,
      painted: ready || snapshot !== null,
      online,
      isSignedIn,
      store,
      decks: rendered,
      revision,
      syncing: status.syncing,
      pending: status.pending,
      failed: status.failed,
      dead: status.dead,
      lastError: status.lastError,
      lastFailedType: status.lastFailedType,
      retry,
      refresh,
      pull,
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
      revision,
      status,
      retry,
      refresh,
      pull,
      refreshError,
      retryRefresh,
    ]
  );
}
