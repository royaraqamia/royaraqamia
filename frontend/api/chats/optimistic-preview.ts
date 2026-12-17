import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { ChatMessage } from '@/shared/contracts/chat';

import { ChatsLocalStore } from './local-store';

/**
 * Paints an outgoing message into the Chats list's cached row before the
 * server answers. It is best-effort cache work: a store that cannot open
 * leaves the list to its normal read rather than refusing the send.
 */
export async function previewOutgoingMessage(
  identity: LocalIdentity,
  conversationId: string,
  message: ChatMessage,
  fallback?: { title: string; specialistKey?: string | null }
): Promise<void> {
  if (!identity || !conversationId) return;
  try {
    const store = await ChatsLocalStore.open(identity);
    try {
      await store.previewMessage(conversationId, message, fallback);
    } finally {
      store.close();
    }
  } catch {
    // The list's next read is the source of truth; the optimistic row is a
    // convenience, never a reason to fail a send.
  }
}
