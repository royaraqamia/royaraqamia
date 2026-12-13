import { communityEngagementRateLimitPolicy } from '@/backend/config/rate-limiter';
import { getPostEngagement } from '@/backend/controllers/community';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

/**
 * The numbers behind one page of cards (#1573).
 *
 * One request for the page rather than one per card: the set of ids is the
 * body, so it never becomes part of a URL or of a cache key. `no-store`, because
 * `liked` is about the caller.
 *
 * The IP ceiling and the body ceiling are the descriptor's (#2470): the limit
 * meets the request before the body is read, and the body is never resident
 * past a megabyte.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => communityEngagementRateLimitPolicy(ip) },
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ body }) => getPostEngagement(body),
  }
);
