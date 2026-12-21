import { request } from '@/frontend/transport/http';
import type {
  ChatConversationSummary,
  ChatForwardInput,
  ChatForwardMember,
  ChatForwardResponse,
  ChatThreadPage,
} from '@/shared/contracts/chat';

/** The active conversations the forward picker shows (one wide page). */
export async function getForwardChatThreads(): Promise<ChatThreadPage> {
  const result = await request<{
    success: boolean;
    threads?: ChatConversationSummary[];
    nextCursor?: string | null;
  }>('/api/chats?limit=100', { cache: 'no-store' });
  return { threads: result.threads ?? [], nextCursor: result.nextCursor ?? null };
}

/**
 * Forward settled messages to one or more conversations or agent roles. The
 * server copies the bytes and derives the live link; a per-target result lets
 * the surface toast each success and retry a failed destination alone.
 *
 * Kept out of the chats transport the shell already carries: only the lazy
 * forward picker imports this module.
 */
export async function forwardChatMessages(input: ChatForwardInput): Promise<ChatForwardResponse> {
  return request<ChatForwardResponse>('/api/chats/forward', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * The forward picker's verified-member search, with the active direct chat
 * each member already has (or null when only a request exists).
 */
export async function searchForwardMembers(
  query: string,
  options: { signal?: AbortSignal } = {}
): Promise<ChatForwardMember[]> {
  if (query.trim().length < 2) return [];
  const result = await request<{ success: boolean; members?: ChatForwardMember[] }>(
    `/api/chats/forward/targets?q=${encodeURIComponent(query.trim())}`,
    { cache: 'no-store', signal: options.signal }
  );
  return result.members ?? [];
}
