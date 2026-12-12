import { prefetchRead, type PrefetchHandle } from '@/frontend/state/cached-read';
import { GUEST_IDENTITY, readPersistedIdentity } from '@/frontend/shared/local-store/identity';
import type { PostCommentsResponse } from '@/shared/contracts/community';
import {
  POST_COMMENTS_STALE_AFTER_MS,
  postCommentsKey,
  readPostComments,
  trimPostCommentsSnapshot,
} from './post-comments-read';

/**
 * Fills a post's comment thread from the card's gesture (#2400).
 *
 * The post document is a cached shell, so the comments are the only read a tap
 * on a card still waits for after mount. The identity is the one the device
 * remembers, which is the partition `useLocalIdentity` will hand the mounted
 * thread; a guest and a member read the same public rows, so the copy is valid
 * for both.
 *
 * Loaded lazily from the card's handler: a feed a member only scrolls must not
 * carry this module, and the read it starts, in its first chunk.
 */
export function warmPostComments(slug: string): PrefetchHandle {
  return prefetchRead<PostCommentsResponse>({
    identity: readPersistedIdentity() ?? GUEST_IDENTITY,
    key: postCommentsKey(slug),
    read: (signal) => readPostComments(slug, signal),
    snapshotTrim: trimPostCommentsSnapshot,
    skipIfFreshMs: POST_COMMENTS_STALE_AFTER_MS,
  });
}
