'use client';

import { useCallback, useEffect, useState } from 'react';

import { getChatUnreadTotals } from '@/frontend/api/chat-badge';
import { useSession } from '@/frontend/state/session-provider';
import { subscribeToPostgresChanges } from '@/frontend/transport/supabase/realtime';
import { chatBadgeFromList, useChatBadgeFromList } from './unread-badge';

/**
 * The Chats tab badge: the count the shell's boot read already carries (#2393).
 *
 * It draws conversations with unread, not messages (ADR-0244) — the number a
 * member acts on, the same count WhatsApp shows, while the list's rows keep
 * their own per-thread message counts. `/api/me` answers it on the page's first
 * paint, together with the profile, so a primary route pays one read rather than
 * a separate aggregate mounted by the bar. The bar reads its own aggregate only
 * when the boot carried none, and after a remount that follows a client
 * navigation (reading a thread changes the number, and the boot is the page's
 * first answer, not a cache).
 *
 * It refreshes only when a message or the member's own roster row actually
 * changes, never on a timer. A failed read keeps the last number rather than
 * claiming zero unread.
 *
 * On the list's own screen the list publishes the number instead (#2262): the
 * rows are already there, so this hook opens no channel and reads no aggregate
 * while a list is mounted, and resumes both the moment it unmounts.
 */

/**
 * The account whose boot answer this page life has already painted. Module
 * state on purpose: a page life is the module's life, so a fresh document load
 * starts a fresh answer while a remount inside the page does not.
 */
let bootConsumedFor: string | null = null;

/** Start a fresh page life. Tests only; the browser gets this for free. */
export function resetChatBadgeBoot(): void {
  bootConsumedFor = null;
}

export function useChatUnreadConversations(enabled: boolean, userId: string | null): number {
  const fromList = useChatBadgeFromList(enabled ? userId : null);
  const { chatUnread, chatUnreadFor } = useSession();
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!enabled || !userId) {
      setCount(0);
      return;
    }
    // A real answer supersedes the boot's: a refresh that lands before the boot
    // paints must not be overwritten by the older number (#2393).
    bootConsumedFor = userId;
    try {
      const totals = await getChatUnreadTotals();
      setCount(totals.conversations);
    } catch {
      // The last answer stays: a network blip is not "nothing is unread".
    }
  }, [enabled, userId]);

  // Declared before the boot effect on purpose: on the page's first mount this
  // one must see that the boot has *not* answered yet, so it leaves the read to
  // `/api/me` instead of racing it. A remount sees the consumed answer and
  // re-reads.
  useEffect(() => {
    if (!enabled || !userId) {
      setCount(0);
      return;
    }
    // The mounted list is the one authority for this screen (#2262).
    if (fromList !== null) return;

    let stopped = false;
    let stop: (() => void) | null = null;
    // Read before the deferred start: the boot effect below settles in this
    // same commit, and that must not turn the page's first mount into a remount.
    const bootAlreadyPainted = bootConsumedFor === userId;

    const start = () => {
      // The list mounts in the same commit as this bar, so the aggregate waits
      // one tick: on `/chats` the list's own answer is already published and
      // this read never happens at all.
      if (stopped || chatBadgeFromList(userId) !== null) return;
      // A page's first mount awaits the boot; a remount re-reads (#2393).
      if (bootAlreadyPainted) void refresh();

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

  // The boot read's answer, painted once per page life.
  useEffect(() => {
    if (!enabled || !userId || chatUnreadFor !== userId) return;
    if (bootConsumedFor === userId) return;
    bootConsumedFor = userId;

    // The mounted list is the one authority for this screen (#2262). It stays
    // mounted across this effect, and its own answer takes over the badge.
    if (fromList !== null) return;

    if (chatUnread) {
      setCount(chatUnread.conversations);
      return;
    }
    // The boot answered without a count: fall back to the bar's own read.
    void refresh();
  }, [enabled, userId, chatUnreadFor, chatUnread, fromList, refresh]);

  return fromList ?? count;
}
