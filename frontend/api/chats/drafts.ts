import type { ComposerDraftRemote } from '@/frontend/state/use-composer-draft';
import { request } from '@/frontend/transport/http';
import type { ChatDraft } from '@/shared/contracts/chat';

interface ChatDraftResponse {
  success: boolean;
  draft?: ChatDraft | null;
  error?: string;
}

/** One scope's draft, or null when the member has not started a sentence. */
export async function getChatDraft(scope: string): Promise<ChatDraft | null> {
  const result = await request<ChatDraftResponse>(
    `/api/chats/drafts?scope=${encodeURIComponent(scope)}`,
    { cache: 'no-store' }
  );
  return result.draft ?? null;
}

/** The words as they stand; an empty body removes the row on the server. */
export async function saveChatDraft(scope: string, body: string): Promise<ChatDraft | null> {
  const result = await request<ChatDraftResponse>('/api/chats/drafts', {
    method: 'PUT',
    body: JSON.stringify({ scope, body }),
  });
  return result.draft ?? null;
}

/** The words were sent (or wiped): forget them on the server too. */
export async function deleteChatDraft(scope: string): Promise<void> {
  await request<{ success: boolean }>(`/api/chats/drafts?scope=${encodeURIComponent(scope)}`, {
    method: 'DELETE',
  });
}

/**
 * The seam the composer injects. One object, so every chat composer syncs the
 * same way; the scope key is the argument, never the instance.
 */
export const CHAT_DRAFT_REMOTE: ComposerDraftRemote = {
  read: getChatDraft,
  save: saveChatDraft,
  clear: deleteChatDraft,
};
