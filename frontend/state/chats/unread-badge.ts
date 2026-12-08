'use client';

import { useSyncExternalStore } from 'react';

/**
 * The Chats list's answer for the bar's badge, while it is mounted (#2262).
 *
 * The list already holds every row and its own unread count, and the bar wants
 * the same fact. On `/chats` both are drawn at once, so the bar reads the list's
 * number instead of opening a second `chat_messages` subscription and a second
 * aggregate read: one screen, one answer. Anywhere else nothing is published and
 * the bar falls back to `useChatUnreadConversations`' own read.
 *
 * The number is conversations with unread, never a message sum (ADR-0244). The
 * mounted list counts the rows it holds, so the badge on this screen is exactly
 * the rows it can point at — which is the number the member is looking at.
 */
interface Published {
  userId: string;
  conversations: number;
}

let published: Published | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Publish the list's count, or `null` when the list unmounts. */
export function publishChatBadge(userId: string | null, conversations: number | null): void {
  if (!userId || conversations === null) {
    if (published === null) return;
    published = null;
    emit();
    return;
  }

  if (published?.userId === userId && published.conversations === conversations) return;
  published = { userId, conversations };
  emit();
}

/** The list's count for this member, or `null` when no list is mounted. */
export function chatBadgeFromList(userId: string | null): number | null {
  return published !== null && published.userId === userId ? published.conversations : null;
}

/** The list's count for this member, or `null` when no list is mounted. */
export function useChatBadgeFromList(userId: string | null): number | null {
  return useSyncExternalStore(
    subscribe,
    () => chatBadgeFromList(userId),
    () => null
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
