import { request } from '@/frontend/transport/http';

/**
 * The bottom bar's badge: one aggregate read, kept out of the chats transport.
 *
 * The bar is part of the shell, so whatever this module imports is downloaded on
 * every route. `frontend/api/chats.ts` is the whole chats transport (730 lines,
 * every thread and message call); importing it here put the surface's bundle on
 * `/`, `/community` and the rest, and the shipped-weight gate priced it (#1803,
 * ADR-0244). This file answers the two numbers the badge needs and nothing else.
 *
 * It is deliberately not the list endpoint (#1803): the bar must never read the
 * conversations to count them.
 */
export interface ChatUnreadTotals {
  messages: number;
  conversations: number;
}

export async function getChatUnreadTotals(): Promise<ChatUnreadTotals> {
  const result = await request<{ count?: number; conversations?: number }>(
    '/api/chats/unread-count',
    { cache: 'no-store' }
  );
  return {
    messages: result.count ?? 0,
    conversations: result.conversations ?? 0,
  };
}
