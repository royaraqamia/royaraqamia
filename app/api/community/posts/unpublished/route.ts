import { listOwnUnpublishedPosts } from '@/backend/controllers/blogpress';
import { defineRoute } from '@/backend/transport/route';

/**
 * The owner's draft and scheduled rows, for the profile that draws them.
 *
 * The route is the caller's own read and nothing else: the handler takes the
 * session's id, never a handle or an author passed in, so a member can only ask
 * for their own unpublished work. `who: 'member'` makes the seam answer
 * `no-store` for it like every authenticated read.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listOwnUnpublishedPosts(identity),
  }
);
