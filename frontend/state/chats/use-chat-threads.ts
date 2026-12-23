'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import { useSession } from '@/frontend/state/session-provider';
import {
  getChatThreads,
  respondToChat,
  startDirectChat,
  subscribeToChatConversationList,
  subscribeToChatList,
} from '@/frontend/api/chats';
import { CHAT_REALTIME_DEBOUNCE_MS, trailingDebounce } from '@/frontend/shared/trailing-debounce';
import { publishChatBadge } from './unread-badge';
import { ChatsLocalStore, type StoredThread } from '@/frontend/api/chats/local-store';
import { createChatHttpSyncTransport } from '@/frontend/api/chats/sync-transport';
import { ChatsSyncEngine } from '@/frontend/api/chats/sync-engine';
import { flushOutbox } from '@/frontend/shared/local-store/background-sync';
import type { SyncEngine } from '@/frontend/shared/local-store/sync-engine';
import { identityUserId, type LocalIdentity } from '@/frontend/shared/local-store/identity';
import {
  halveList,
  screenful,
  useSnapshot,
  useSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { logger } from '@/frontend/shared/logger';
import type { ChatConversationSummary } from '@/shared/contracts/chat';
import { withoutLivePhase } from './live-phase';
import { chatThreadsInitialState, chatThreadsReducer } from './use-chat-threads.reducer';

/**
 * A failed call's own sentence, or the caller's copy when it carries none.
 *
 * `request` throws on a 4xx/5xx with the server's Arabic message, and this
 * surface answers a refusal as text rather than as an outage — so the write
 * helpers below never reject: an unhandled rejection is a click that appears to
 * do nothing.
 */
function failureOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The list's snapshot route (#495): the rows the tab last painted (#1033). */
export const CHATS_SNAPSHOT_ROUTE = 'chats';

interface ChatsListSnapshot {
  threads: StoredThread[];
}

/** The byte budget's second pass over the list. */
function trimChatsList(data: ChatsListSnapshot): ChatsListSnapshot | null {
  const threads = halveList(data.threads);
  return threads.length === 0 ? null : { threads };
}

export interface ChatThreadsState {
  threads: ChatConversationSummary[];
  unreadCount: number;
  isLoading: boolean;
  /**
   * Rows are on screen: the store answered, or the last painted list stands in
   * (#1033). The tab draws its failure face only when this is false, because an
   * unreachable server with a cached list is not "you have no conversations"
   * (ADR-0031).
   */
  painted: boolean;
  /**
   * The list has been read: the network answered, or the device put rows on
   * screen. An empty store is not an answer on its own — only the read that could
   * have filled it is — so the empty sentence is reachable only after this is
   * true, never while the read is still out (#2139).
   */
  answered: boolean;
  /**
   * Why the last read failed, or null when it answered. With a cached list the
   * tab keeps drawing the rows and the reason is kept for the next empty read.
   */
  error: unknown;
  /** The next page's opaque cursor, or null when the list is exhausted. */
  nextCursor: string | null;
  /** One bounded read per page step; a no-op once the cursor is exhausted. */
  loadMore: () => Promise<void>;
  refresh: () => Promise<void>;
  respond: (id: string, answer: 'accept' | 'decline') => Promise<string | null>;
  start: (userId: string) => Promise<string | null>;
}

/**
 * The Chats tab's list: the threads the caller can see, their unread total and
 * the two writes the list itself owns (answering a request, opening a thread).
 *
 * The read paints from the device first (#1033): the list's twenty rows live in
 * `chats__<identity>`, so a cold navigation or a phone with no signal shows the
 * conversations it already knew instead of a spinner, and the network answer
 * replaces them when it arrives. Realtime is a hint, never a payload (ADR-0060):
 * an event means "pull again".
 */
export function useChatThreads(enabled: boolean, identity: LocalIdentity): ChatThreadsState {
  const session = useSession();
  const { user } = session;
  const hasLiveSession = session.hasLiveSession ?? Boolean(user);
  const [state, dispatch] = useReducer(chatThreadsReducer, undefined, chatThreadsInitialState);
  const { threads, readyFor, error } = state;
  const storeRef = useRef<ChatsLocalStore | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  // The cursor travels through a ref so a timer's or a stream's `refresh` can
  // never resume an old page after the panel stepped to a newer one.
  const cursorRef = useRef<string | null>(null);

  const ready = readyFor === identity;
  // The last screen this identity painted (#495), read during render: the rows
  // are on the device already, and opening the store is asynchronous.
  const snapshot = useSnapshot<ChatsListSnapshot>(identity, CHATS_SNAPSHOT_ROUTE);

  const refresh = useCallback(async () => {
    if (!enabled) {
      dispatch({ type: 'cleared' });
      return;
    }

    try {
      cursorRef.current = null;
      const { threads: rows, nextCursor } = await getChatThreads();
      // Write the answer down before painting it, so the next cold start reads
      // exactly what this one drew.
      await storeRef.current?.saveThreads(rows);
      dispatch({ type: 'refreshed', threads: rows, nextCursor });
    } catch (cause) {
      // The device's rows stay on screen; only a read with nothing cached is a
      // failure the tab draws.
      dispatch({ type: 'refreshFailed', error: cause });
    }
  }, [enabled]);

  const loadMore = useCallback(async () => {
    if (!enabled || cursorRef.current === null) return;
    try {
      const { threads: rows, nextCursor } = await getChatThreads(cursorRef.current);
      await storeRef.current?.saveThreads(rows);
      cursorRef.current = nextCursor;
      dispatch({ type: 'appended', threads: rows, nextCursor });
    } catch (cause) {
      // The rows already on screen stay; the page can be asked for again.
      dispatch({ type: 'refreshFailed', error: cause });
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      storeRef.current = null;
      dispatch({ type: 'reset' });
      return;
    }

    let cancelled = false;
    let opened: ChatsLocalStore | null = null;

    ChatsLocalStore.open(identity)
      .then(async (store) => {
        opened = store;
        if (cancelled) return store.close();

        // Read before the sweep: the rows are the first frame's paint, and the
        // thirty-day retention (#1033) is housekeeping that must not stand
        // between the member and the conversations already on the device. The
        // prune still runs in the same open, and the read after it is the
        // network's own answer.
        const cached = await store.getThreads();
        if (cancelled) return store.close();

        storeRef.current = store;
        if (cached.length > 0) dispatch({ type: 'storeRows', threads: cached });
        dispatch({ type: 'storeAnswered', identity });
        void store.prune().catch((cause) => {
          logger.warn('Chats list prune failed', { error: String(cause) });
        });

        store.subscribeWrites(() => {
          void store.getThreads().then((rows) => {
            if (!cancelled) dispatch({ type: 'storeRows', threads: rows });
          });
          flushOutbox(engineRef.current);
        });

        // Leaving a thread must not strand what was typed in it: the list opens
        // the same queue and flushes it (#1033).
        engineRef.current = new ChatsSyncEngine({
          store,
          transport: createChatHttpSyncTransport(store),
          isSignedIn: () => identityUserId(identity) !== null,
        });
        engineRef.current.onSync(() => {
          void refresh();
        });
        void engineRef.current.flush();

        await refresh();
      })
      .catch((cause) => {
        // A store that cannot open is a cache that is not there, not a broken
        // tab: the read below is still what the member came for.
        logger.error('Failed to open the Chats Local Store', { error: String(cause) });
        if (!cancelled) {
          dispatch({ type: 'storeAnswered', identity });
          void refresh();
        }
      });

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
      opened?.close();
      storeRef.current = null;
    };
  }, [enabled, identity, refresh]);

  const unreadCount = useMemo(
    () => threads.reduce((total, thread) => total + thread.unreadCount, 0),
    [threads]
  );

  const respond = useCallback(
    async (id: string, answer: 'accept' | 'decline') => {
      try {
        const result = await respondToChat(id, answer);
        await refresh();
        return result.success ? null : (result.error ?? 'تعذّر تنفيذ الطلب');
      } catch (error) {
        return failureOf(error, 'تعذّر تنفيذ الطلب');
      }
    },
    [refresh]
  );

  const start = useCallback(
    async (userId: string) => {
      try {
        const result = await startDirectChat(userId);
        if (!result.success || !result.conversationId) return null;
        await refresh();
        return result.conversationId;
      } catch {
        return null;
      }
    },
    [refresh]
  );

  // What the list paints with, and what it records (#495): the store's rows once
  // they have answered, the last painted screen before that.
  const rendered = useMemo(
    () =>
      ready
        ? threads
        : ((snapshot?.threads ?? []) as ChatConversationSummary[]).map(withoutLivePhase),
    [ready, threads, snapshot]
  );

  const recorded = useMemo(
    () => (ready ? { threads: screenful(threads) as StoredThread[] } : null),
    [ready, threads]
  );
  useSnapshotRecorder(identity, CHATS_SNAPSHOT_ROUTE, recorded, { trim: trimChatsList });

  /**
   * The conversations the message binding names (#2262). A stable key, because
   * the row array is new on every refresh and a re-subscribe per read would be
   * the cost this change removes.
   */
  const conversationKey = useMemo(
    () => [...new Set(rendered.map((thread) => thread.id))].sort().join(','),
    [rendered]
  );

  /**
   * One read per burst (ADR-0060, #2262): ten inserts in a thread the member is
   * not looking at are one list read, not ten.
   */
  const refreshSoon = useMemo(
    () => trailingDebounce(() => void refresh(), CHAT_REALTIME_DEBOUNCE_MS),
    [refresh]
  );

  useEffect(() => () => refreshSoon.cancel(), [refreshSoon]);

  useEffect(() => {
    if (!enabled || !hasLiveSession || !user) return;
    return subscribeToChatList(user.id, conversationKey ? conversationKey.split(',') : [], () =>
      refreshSoon.schedule()
    );
  }, [enabled, hasLiveSession, user, conversationKey, refreshSoon]);

  // The projected live phase and archive stamp live on the conversation row.
  // A phase change is a list refresh, so the row indicator moves in realtime
  // without waiting for a message to arrive.
  useEffect(() => {
    if (!enabled || !hasLiveSession || !user) return;
    return subscribeToChatConversationList(conversationKey ? conversationKey.split(',') : [], () =>
      refreshSoon.schedule()
    );
  }, [enabled, hasLiveSession, user, conversationKey, refreshSoon]);

  /**
   * The binding names the threads the list holds, so a thread past the page it
   * stopped at is not heard. Coming back to the tab is what bounds that: the
   * list is read once more, and the member who has more threads than a page
   * sees one that returned to the top since they left (#2262).
   */
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;

    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshSoon.schedule();
    };
    const onOnline = () => refreshSoon.schedule();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, refreshSoon]);

  /**
   * On its own screen the list is the bar's badge (#2262): the rows are already
   * here, so the mount publishes the count of conversations with unread and the
   * bar opens neither a second channel nor a second aggregate. The aggregate
   * answers everywhere else.
   */
  const unreadConversations = useMemo(
    () => rendered.filter((thread) => thread.unreadCount > 0).length,
    [rendered]
  );

  const selfId = identityUserId(identity);

  // The hold and the number are two effects on purpose: the hold is what says
  // "a list is mounted", and it must not be released and retaken every time a
  // row's unread changes.
  useEffect(() => {
    if (!enabled || !selfId) return;
    return () => publishChatBadge(selfId, null);
  }, [enabled, selfId]);

  useEffect(() => {
    if (!enabled || !selfId) return;
    publishChatBadge(selfId, unreadConversations);
  }, [enabled, selfId, unreadConversations]);

  return {
    threads: rendered,
    unreadCount,
    isLoading: !ready && snapshot === null,
    painted: rendered.length > 0,
    answered: state.readAnswered || rendered.length > 0,
    error,
    nextCursor: state.nextCursor,
    loadMore,
    refresh,
    respond,
    start,
  };
}
