import { communityEngagementRateLimitPolicy } from '@/backend/config/rate-limiter';
import { createPostComment, getPostComments } from '@/backend/controllers/community';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import { COMMUNITY_INDEX_CURSOR_MAX_LENGTH } from '@/shared/contracts/community-constants';

/** The longest cursor a client may hand back; a real one is ~70 base64url chars. */
const MAX_CURSOR_LENGTH = COMMUNITY_INDEX_CURSOR_MAX_LENGTH;

type CommentParams = { slug: string };

/**
 * The dynamic segment is a named record, not the default index signature, so
 * the handler reads `params.slug` as a string. Next's own route files spell
 * this type inline; the descriptor takes it as the seam's type parameter.
 */
function defineCommentRoute<const F extends RouteFacts, O extends RouteOutcome = RouteOutcome>(
  facts: F,
  options: RouteOptions<F, CommentParams, O>
) {
  return defineRoute<F, CommentParams, O>(facts, options);
}

/**
 * One keyset page of a post's comments, newest first (#1573).
 *
 * The ceiling is the descriptor's and meets the request before the cursor is
 * read; the cursor bound is below it, because a too-long cursor is a malformed
 * request rather than a spent budget.
 */
export const GET = defineCommentRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => communityEngagementRateLimitPolicy(ip) },
    handler: async ({ request, params }) => {
      const cursor = request.nextUrl.searchParams.get('cursor');

      if (cursor && cursor.length > MAX_CURSOR_LENGTH) {
        return jsonResult(400, { error: 'مرجع التصفّح غير صالح.' }, { headers: NO_STORE });
      }

      return getPostComments(params.slug, cursor || null);
    },
  }
);

/**
 * Write one comment on the post (#1573).
 *
 * The write needs no rate ceiling of its own — the signed-in door and the
 * schema are what bound it — but its body still arrives through the transport's
 * byte ceiling instead of a bare `request.json()` (#2101).
 */
export const POST = defineCommentRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, body, params }) => createPostComment(identity, params.slug, body),
  }
);
