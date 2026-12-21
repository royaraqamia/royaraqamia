import { request } from '@/frontend/transport/http';
import type {
  ChatForwardInput,
  ChatForwardMember,
  ChatForwardResponse,
} from '@/shared/contracts/chat';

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
