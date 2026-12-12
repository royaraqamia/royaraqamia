import type { ComposerDraftRemote } from '@/frontend/state/use-composer-draft';
import { request } from '@/frontend/transport/http';
import type { ChatAttachmentInput, ChatDraft } from '@/shared/contracts/chat';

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

/**
 * One half of the draft as it stands. An omitted half keeps what the server
 * holds, so the words' debounce and a file's upload cannot erase each other;
 * `body: ''` clears the words while the files stay. `conversationId` is the
 * hidden thread a first assistant file minted (#2420).
 */
export async function saveChatDraft(
  scope: string,
  input: {
    body?: string;
    attachments?: ChatAttachmentInput[];
    conversationId?: string;
  }
): Promise<ChatDraft | null> {
  const result = await request<ChatDraftResponse>('/api/chats/drafts', {
    method: 'PUT',
    body: JSON.stringify({ scope, ...input }),
  });
  return result.draft ?? null;
}

/** The draft was sent (or wiped): forget it on the server too. */
export async function deleteChatDraft(scope: string): Promise<void> {
  await request<{ success: boolean }>(`/api/chats/drafts?scope=${encodeURIComponent(scope)}`, {
    method: 'DELETE',
  });
}

/**
 * The seam the composer injects. One object, so every chat composer syncs the
 * same way; the scope key is the argument, never the instance.
 */
export const CHAT_DRAFT_REMOTE: ComposerDraftRemote<ChatAttachmentInput[]> = {
  read: async (key) => {
    const draft = await getChatDraft(key);
    return draft
      ? {
          body: draft.body,
          updatedAt: draft.updatedAt,
          attachments: draft.attachments ?? [],
          conversationId: draft.conversationId ?? null,
        }
      : null;
  },
  save: async (key, body, attachments, conversationId) => {
    const draft = await saveChatDraft(key, { body, attachments, conversationId });
    return draft
      ? {
          body: draft.body,
          updatedAt: draft.updatedAt,
          attachments: draft.attachments ?? [],
          conversationId: draft.conversationId ?? null,
        }
      : null;
  },
  clear: deleteChatDraft,
};
