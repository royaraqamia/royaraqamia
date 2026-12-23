'use client';

import { attachmentMediaSession } from '@/frontend/api/chats/attachment-media-session';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';

/**
 * The attachment media session's synchronous blob URL for this row, or null.
 * Shared by picture, audio and video previews so a device copy paints on the
 * first render instead of waiting a tick for the resolver.
 */
export function useCachedAttachmentUrl(attachmentId: string): string | null {
  const { identity } = useLocalIdentity();
  return attachmentMediaSession(identity).peekCached(attachmentId);
}
