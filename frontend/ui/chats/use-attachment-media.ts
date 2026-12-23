'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { attachmentMediaSession } from '@/frontend/api/chats/attachment-media-session';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';

/**
 * The synchronous blob URL an attachment's media session already holds, or
 * null. The session is keyed by the same identity the thread's hook uses, so a
 * row reads the device's copy on its first render instead of starting at a
 * loading placeholder, and its mounted rows keep their blob URLs from being
 * evicted underneath them.
 */
export function useCachedAttachmentMediaUrl(attachmentId: string): string | null {
  const { identity } = useLocalIdentity();
  const session = useMemo(() => attachmentMediaSession(identity), [identity]);
  const subscribe = useMemo(
    () =>
      (listener: () => void): (() => void) =>
        session.subscribe(listener),
    [session]
  );
  const getSnapshot = useMemo(
    () => (): string | null => session.peekCached(attachmentId),
    [session, attachmentId]
  );
  useEffect(() => {
    session.retain(attachmentId);
    return () => session.release(attachmentId);
  }, [session, attachmentId]);
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
