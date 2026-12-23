import { CHAT_MEDIA_PREVIEW_ROUTE } from '@/shared/contracts/chat-media-constants';

/**
 * The same-origin page-picture URL for one chat PDF page.
 *
 * The browser sends the member's own cookie with every request; the route
 * re-checks membership and pins generated media paths to their conversation.
 * Nothing here carries a signed storage URL or a bucket path of the attachment.
 */
export function chatAttachmentPreviewUrl(
  conversationId: string,
  attachmentId: string,
  page: number
): string {
  return `/api/chats/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(
    attachmentId
  )}/preview?page=${encodeURIComponent(String(page))}`;
}

export function chatMediaPreviewUrl(
  conversationId: string,
  storagePath: string,
  mimeType: string,
  page: number
): string {
  const query = new URLSearchParams({
    conversationId,
    path: storagePath,
    mimeType,
    page: String(page),
  });
  return `${CHAT_MEDIA_PREVIEW_ROUTE}?${query.toString()}`;
}
