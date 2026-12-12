import { fetchPostComments } from '@/frontend/api/community-engagement';
import { SNAPSHOT_SCREENFUL, halveList, screenful } from '@/frontend/shared/local-store/snapshot';
import type { PostCommentsResponse } from '@/shared/contracts/community';

/**
 * A post's first comments page: the one read the post document does not carry.
 *
 * The key, the trim and the freshness window live here because two callers
 * write the same cache entry: the mounted thread and the intent warm that runs
 * before it (#2400). A warm that guessed any of them would fill a tier the
 * mounted hook never reads, or paint a first frame of a different shape.
 */
export const POST_COMMENTS_STALE_AFTER_MS = 30_000;

export function postCommentsKey(slug: string): string {
  return `community:comments:${slug}`;
}

/** A public thread, so the first screenful may live in the synchronous snapshot. */
export function trimPostCommentsSnapshot(page: PostCommentsResponse): PostCommentsResponse {
  return {
    ...page,
    comments:
      page.comments.length > SNAPSHOT_SCREENFUL
        ? screenful(page.comments)
        : halveList(page.comments),
  };
}

export function readPostComments(
  slug: string,
  signal?: AbortSignal
): Promise<PostCommentsResponse> {
  return fetchPostComments(slug, null, signal);
}
