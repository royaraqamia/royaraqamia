import { communitySearchRateLimitPolicy } from '@/backend/config/rate-limiter';
import { loadCommunitySearch } from '@/backend/loaders/community';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { CommunitySearchQuerySchema } from '@/shared/contracts/community';

/**
 * People + post suggestions for the community search combobox.
 *
 * Anonymous by design, so the input is bounded before it reaches the database
 * (two uncached queries per call) and the caller is throttled per IP. A blank
 * query is the client's "no search" state and answers empty without any I/O.
 */
export const GET = defineRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => communitySearchRateLimitPolicy(ip) },
    handler: async ({ request }) => {
      const parsed = CommunitySearchQuerySchema.safeParse({
        q: request.nextUrl.searchParams.get('q') ?? '',
      });
      if (!parsed.success) {
        return jsonResult(
          400,
          {
            success: false,
            error: parsed.error.issues[0]?.message ?? 'عبارة البحث غير صالحة.',
          },
          { headers: NO_STORE }
        );
      }

      const query = parsed.data.q;
      if (!query) return jsonResult(200, { people: [], posts: [] }, { headers: NO_STORE });

      return jsonResult(200, await loadCommunitySearch(query), { headers: NO_STORE });
    },
  }
);
