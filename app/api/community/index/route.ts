import { COMMUNITY_PAGE_SIZE } from '@/app/community/_components/constants';
import { communitySearchRateLimitPolicy } from '@/backend/config/rate-limiter';
import { loadCommunityIndex } from '@/backend/loaders/community';
import { NO_STORE, publicEdgeCache } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { CommunityIndexQuerySchema } from '@/shared/contracts/community';

/**
 * Public feed page. `loadCommunityIndex` is wrapped in `unstable_cache` keyed on
 * its arguments, so both the query and the cursor are bounded before they can
 * become part of that key — an unbounded attacker-controlled string would grow
 * the cache key space without limit.
 *
 * The ceiling is installed by the descriptor now, so it meets the request
 * before the query is parsed (#2470): the order is the route's, not a line a
 * reviewer has to find.
 */
export const GET = defineRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => communitySearchRateLimitPolicy(ip) },
    handler: async ({ request }) => {
      const params = request.nextUrl.searchParams;
      const parsed = CommunityIndexQuerySchema.safeParse({
        q: params.get('q') ?? '',
        cursor: params.get('cursor') || null,
      });
      if (!parsed.success) {
        return jsonResult(
          400,
          {
            success: false,
            error: parsed.error.issues[0]?.message ?? 'مرجع التصفّح غير صالح.',
          },
          { headers: NO_STORE }
        );
      }

      const { posts, nextCursor } = await loadCommunityIndex(
        parsed.data.cursor,
        parsed.data.q,
        COMMUNITY_PAGE_SIZE
      );

      return jsonResult(200, { posts, nextCursor }, { headers: publicEdgeCache(300) });
    },
  }
);
