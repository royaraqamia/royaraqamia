'use client';

import {
  CHAT_TYPING_TIMEOUT_MS,
  CHAT_RECORDING_TIMEOUT_MS,
} from '@/shared/contracts/chat-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { acquireChatPresence } from '@/frontend/state/chats/presence-channels';
import type {
  ChatConversationSummary,
  ChatPresenceEvent,
  ChatPresenceState,
} from '@/shared/contracts/chat';

/** The states the list is drawing right now, keyed by conversation id. */
export type ChatPresenceMap = Readonly<Record<string, ChatPresenceState>>;

/**
 * How far past the viewport a row still counts as "on screen": a row a flick
 * away joins before it is read, so its line is there when it arrives (#2262).
 */
const PRESENCE_ROOT_MARGIN = '200px 0px';

export interface ChatPresenceList {
  presence: ChatPresenceMap;
  /**
   * Attach to a row's element. A row joins its topic when it is near the
   * viewport and releases it when it leaves, so a long list costs the rows the
   * member can see rather than the whole page (#2262).
   */
  observe: (conversationId: string) => (node: HTMLElement | null) => void;
}

/**
 * The chats list's presence (ADR-0167): one subscription per row it can hear.
 *
 * Presence lives on the conversation's own topic, so the list wants a channel
 * per direct, active thread. The channel itself belongs to the conversation
 * rather than to this screen (ADR-0171), so a row it stops drawing releases its
 * claim and the thread the member opens next reclaims the same join. That is
 * the price of the platform's rule — Realtime authorises a join against the
 * `select` policy, so the peer's state cannot be heard on a stream the sender
 * writes into without reading. Each event is drawn only when its sender is the
 * direct thread's own counterpart, so a member cannot make another appear to be
 * writing, and a conversation the list no longer holds is dropped.
 *
 * ADR-0171's amendment (#2262): the join follows the viewport, not the page. A
 * fifty-row page is fifty channels opened for rows the member has not scrolled
 * to; only the rows in or near the viewport are claimed, and one that scrolls
 * away releases its claim into the same grace window, so the topic is still the
 * conversation's rather than the screen's. A browser with no
 * `IntersectionObserver` claims every live row, which is the old behaviour and
 * never a screen with no presence at all.
 */
export function useChatPresenceList(
  threads: ChatConversationSummary[],
  selfId: string | null
): ChatPresenceList {
  const [presence, setPresence] = useState<ChatPresenceMap>({});
  /** The conversation ids whose row is in or near the viewport. */
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const releases = useRef(new Map<string, () => void>());
  /** One observer per screen, and the row each element belongs to. */
  const observer = useRef<IntersectionObserver | null>(null);
  const nodeIds = useRef(new WeakMap<Element, string>());
  const nodes = useRef(new Map<string, HTMLElement>());
  const attach = useRef(new Map<string, (node: HTMLElement | null) => void>());

  /** The counterpart each direct row is allowed to hear from. */
  const peers = useMemo(() => {
    const byConversation = new Map<string, string>();
    for (const thread of threads) {
      if (thread.kind === 'direct' && thread.counterpart) {
        byConversation.set(thread.id, thread.counterpart.id);
      }
    }
    return byConversation;
  }, [threads]);

  // The roster is read through a ref so a refreshed list cannot rejoin a
  // channel it already holds.
  const peersRef = useRef(peers);
  useEffect(() => {
    peersRef.current = peers;
  }, [peers]);

  const forget = useCallback((conversationId: string) => {
    const timer = timers.current.get(conversationId);
    if (timer) clearTimeout(timer);
    timers.current.delete(conversationId);
    setPresence((current) => {
      if (!(conversationId in current)) return current;
      const next = { ...current };
      delete next[conversationId];
      return next;
    });
  }, []);

  const onEvent = useCallback(
    (event: ChatPresenceEvent) => {
      const peer = peersRef.current.get(event.conversationId);
      if (!peer || peer !== event.userId) return;

      const timer = timers.current.get(event.conversationId);
      if (timer) clearTimeout(timer);

      if (event.state === 'stop') {
        forget(event.conversationId);
        return;
      }

      // A const, because the state is read again inside the timer's closure.
      const state = event.state;
      timers.current.set(
        event.conversationId,
        setTimeout(
          () => forget(event.conversationId),
          state === 'recording' ? CHAT_RECORDING_TIMEOUT_MS : CHAT_TYPING_TIMEOUT_MS
        )
      );
      setPresence((current) =>
        current[event.conversationId] === state
          ? current
          : { ...current, [event.conversationId]: state }
      );
    },
    [forget]
  );

  /** The rows whose topic the member may join: a direct, active thread. */
  const live = useMemo(
    () =>
      threads
        .filter(
          (thread) =>
            thread.kind === 'direct' &&
            thread.counterpart !== null &&
            thread.status === 'active' &&
            thread.myStatus === 'active'
        )
        .map((thread) => thread.id),
    [threads]
  );

  /**
   * The observer is created once: a row's ref callback can land before this
   * effect runs, and the nodes it already holds join the observer here.
   */
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;

    const watching = new IntersectionObserver(
      (entries) => {
        setNear((current) => {
          let changed = false;
          const next = new Set(current);
          for (const entry of entries) {
            const conversationId = nodeIds.current.get(entry.target);
            if (!conversationId) continue;
            if (entry.isIntersecting) {
              if (!next.has(conversationId)) {
                next.add(conversationId);
                changed = true;
              }
            } else if (next.delete(conversationId)) {
              changed = true;
            }
          }
          return changed ? next : current;
        });
      },
      { rootMargin: PRESENCE_ROOT_MARGIN }
    );

    observer.current = watching;
    for (const node of nodes.current.values()) watching.observe(node);

    return () => {
      watching.disconnect();
      observer.current = null;
    };
  }, []);

  /** One ref callback per row, reused across renders so a row is not detached. */
  const observe = useCallback((conversationId: string) => {
    const known = attach.current.get(conversationId);
    if (known) return known;

    const watch = (node: HTMLElement | null) => {
      const previous = nodes.current.get(conversationId);
      if (previous && previous !== node) {
        observer.current?.unobserve(previous);
        nodes.current.delete(conversationId);
      }
      if (!node) return;

      nodeIds.current.set(node, conversationId);
      nodes.current.set(conversationId, node);
      observer.current?.observe(node);
    };

    attach.current.set(conversationId, watch);
    return watch;
  }, []);

  /**
   * The rows this screen claims, and the ones it has stopped listening to. A
   * row that leaves the page stops counting as near; its channel waits out the
   * grace window in the registry (ADR-0171), and one that scrolls back in
   * inside it reclaims the same join.
   */
  const claimed = useMemo(() => {
    if (typeof IntersectionObserver === 'undefined') return live;
    return live.filter((conversationId) => near.has(conversationId));
  }, [live, near]);

  // A stable key, because the array itself is new on every list refresh and the
  // effect must not churn a channel that is already joined.
  const claimedKey = claimed.join('|');

  useEffect(() => {
    const held = releases.current;

    // Signing out closes what the screen holds, rather than leaving a joined
    // topic behind for the next member.
    if (!selfId) {
      for (const [conversationId, release] of held) {
        release();
        forget(conversationId);
      }
      held.clear();
      return;
    }

    const wanted = new Set(claimedKey ? claimedKey.split('|') : []);

    for (const [conversationId, release] of held) {
      if (wanted.has(conversationId)) continue;
      release();
      held.delete(conversationId);
      forget(conversationId);
    }

    for (const conversationId of wanted) {
      if (held.has(conversationId)) continue;
      held.set(conversationId, acquireChatPresence(conversationId, selfId, onEvent).release);
    }
  }, [forget, claimedKey, onEvent, selfId]);

  // Leaving the screen releases every claim it made, whatever the list holds.
  // The topic itself waits out the grace window, because the thread this screen
  // opens is the next holder (ADR-0171).
  useEffect(() => {
    const held = releases.current;
    const pending = timers.current;
    return () => {
      for (const release of held.values()) release();
      held.clear();
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
      setPresence({});
    };
  }, []);

  // A conversation that left the list has no row to draw, and its timer would
  // only wake up to set state nobody reads.
  useEffect(() => {
    const onScreen = new Set(live);
    setPresence((current) => {
      const held = new Set(threads.map((thread) => thread.id));
      const next = Object.fromEntries(
        Object.entries(current).filter(([conversationId]) => held.has(conversationId))
      ) as ChatPresenceMap;
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
    setNear((current) => {
      const next = new Set([...current].filter((conversationId) => onScreen.has(conversationId)));
      return next.size === current.size ? current : next;
    });
  }, [threads, live]);

  return { presence, observe };
}
