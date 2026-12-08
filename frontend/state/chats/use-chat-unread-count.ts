'use client';

import { useCallback, useEffect, useState } from 'react';

import { getChatUnreadTotals } from '@/frontend/api/chat-badge';
import { subscribeToPostgresChanges } from '@/frontend/transport/supabase/realtime';
import { chatBadgeFromList, useChatBadgeFromList } from './unread-badge';

/**
 * The Chats tab badge: one aggregate read, independent of the list (#1803).
 *
 * It draws conversations with unread, not messages (ADR-0244) — the number a
 * member acts on, the same count WhatsApp shows, while the list's rows keep
 * their own per-thread message counts. It refreshes only when a message or the
 * member's own roster row actually changes, never on a timer. A failed read
 * keeps the last number rather than claiming zero unread.
 *
 * On the list's own screen the list publishes the number instead (#2262): the
 * rows are already there, so this hook opens no channel and reads no aggregate
 * while a list is mounted, and resumes both the moment it unmounts.
 */
export function useChatUnreadConversations(enabled: boolean, userId: string | null): number {
  const fromList = useChatBadgeFromList(enabled ? userId : null);
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setCount(0);
      return;
    }
    try {
      const totals = await getChatUnreadTotals();
      setCount(totals.conversations);
    } catch {
      // The last answer stays: a network blip is not "nothing is unread".
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !userId) {
      setCount(0);
      return;
    }
    // The mounted list is the one authority for this screen (#2262).
    if (fromList !== null) return;

    let stopped = false;
    let stop: (() => void) | null = null;

    const start = () => {
      // The list mounts in the same commit as this bar, so the aggregate waits
      // one tick: on `/chats` the list's own answer is already published and
      // this read never happens at all.
      if (stopped || chatBadgeFromList(userId) !== null) return;
      void refresh();

      const onChange = () => void refresh();
      const stopMessages = subscribeToPostgresChanges({
        channel: `chat-unread:${userId}`,
        table: 'chat_messages',
        handlers: { onInsert: onChange, onUpdate: onChange, onDelete: onChange },
      });
      const stopRoster = subscribeToPostgresChanges({
        channel: `chat-unread-roster:${userId}`,
        table: 'chat_participants',
        filter: `user_id=eq.${userId}`,
        handlers: { onInsert: onChange, onUpdate: onChange, onDelete: onChange },
      });
      stop = () => {
        stopMessages();
        stopRoster();
      };
    };

    void Promise.resolve().then(start);

    return () => {
      stopped = true;
      stop?.();
    };
  }, [enabled, userId, refresh, fromList]);

  return fromList ?? count;
}
