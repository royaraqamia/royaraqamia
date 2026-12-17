import { sendChatMessage, startDirectChat } from '@/frontend/api/chats';
import { uploadChatAttachmentBlob } from '@/frontend/transport/supabase/chat-attachments';
import { CHAT_ATTACHMENT_MAX_BYTES } from '@/shared/contracts/chat-constants';
import type { FileViewerItem } from '@/shared/contracts/file-viewer';

/**
 * A forward is a copy, not a link: a link to the original row would make the
 * recipient depend on a conversation they are not a member of. The bytes take
 * the same upload path a composer uses, so the ordinary quota still applies.
 */
export async function forwardChatAttachment(
  item: FileViewerItem,
  peerId: string
): Promise<{ ok: true; conversationId: string } | { ok: false }> {
  const started = await startDirectChat(peerId, 'picker');
  if (!started.success || !started.conversationId) return { ok: false };
  const conversationId = started.conversationId;

  const source = await item.resolveUrl();
  if (!source) return { ok: false };
  const blob = await fetch(source).then((response) => {
    if (!response.ok) throw new Error('attachment read failed');
    return response.blob();
  });
  if (blob.size > CHAT_ATTACHMENT_MAX_BYTES) return { ok: false };

  const attachment = await uploadChatAttachmentBlob(conversationId, blob, {
    fileName: item.fileName,
    mimeType: item.mimeType,
  });
  const sent = await sendChatMessage(conversationId, { body: '', attachments: [attachment] });
  if (!sent.success) return { ok: false };

  return { ok: true, conversationId };
}
