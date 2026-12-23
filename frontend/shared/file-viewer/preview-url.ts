import { CHAT_MEDIA_PREVIEW_ROUTE } from '@/shared/contracts/chat-media-constants';

/**
 * The same-origin page-picture URL for one chat PDF page.
 *
 * The browser sends the member's own cookie with every request; the route
 * re-checks membership and pins generated media paths to their conversation.
 * Nothing here carries a signed storage URL or a bucket path of the attachment.
 */
function normalizedRotation(rotation = 0): number {
  return ((Math.trunc(rotation) % 360) + 360) % 360;
}

export function chatAttachmentPreviewUrl(
  conversationId: string,
  attachmentId: string,
  page: number,
  rotation = 0
): string {
  const query = new URLSearchParams({ page: String(page) });
  const degrees = normalizedRotation(rotation);
  if (degrees !== 0) query.set('rotation', String(degrees));
  return `/api/chats/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(
    attachmentId
  )}/preview?${query.toString()}`;
}

export function chatMediaPreviewUrl(
  conversationId: string,
  storagePath: string,
  mimeType: string,
  page: number,
  rotation = 0
): string {
  const query = new URLSearchParams({
    conversationId,
    path: storagePath,
    mimeType,
    page: String(page),
  });
  const degrees = normalizedRotation(rotation);
  if (degrees !== 0) query.set('rotation', String(degrees));
  return `${CHAT_MEDIA_PREVIEW_ROUTE}?${query.toString()}`;
}
