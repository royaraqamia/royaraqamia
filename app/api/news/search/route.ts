import { identity } from '@/backend/config/identity';
import { newsSearchRateLimitPolicy } from '@/backend/config/rate-limiter';
import { loadNewsSearch } from '@/backend/loaders/news';
import { resolveNewsCardCap } from '@/backend/services/news/card-limit';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { newsSearchQuerySchema, type NewsSearchSuggestions } from '@/shared/contracts/news';
import { sanitizeNewsQuery } from '@/shared/contracts/news-constants';

/**
 * Story suggestions for the news search combobox.
 *
 * Public by design, so the input is bounded before it reaches the database
 * (one uncached query per call) and the caller is throttled per IP. A blank
 * query is the client's "no search" state and answers empty without any I/O.
 *
 * A suggestion row is still a story card, so the answer follows the reader's
 * Card allowance exactly as the board does (ADR-0093): a visitor sees one hit,
 * Free five, Pro fifty. Only the fields the combobox paints are returned — the
 * story itself is what the board's search serves, under the same cap.
 *
 * The term is sanitised before the repository builds its `ilike` filter, so a
 * comma or quote cannot reach PostgREST as filter syntax.
 */
export const GET = defineRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => newsSearchRateLimitPolicy(ip) },
    handler: async ({ request }) => {
      const parsed = newsSearchQuerySchema.safeParse({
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

      // A query of punctuation only is blank once sanitised: the same "no search"
      // answer, still without any I/O.
      const query = sanitizeNewsQuery(parsed.data.q);
      if (!query) {
        return jsonResult(200, { hits: [] }, { headers: NO_STORE });
      }

      // An anonymous caller cannot ask the database for their allowance, so the
      // resolver answers the visitor number; an unreadable cap falls back to Free.
      const cap = await resolveNewsCardCap(await resolveViewerId());
      const result: NewsSearchSuggestions = await loadNewsSearch(query, cap);

      return jsonResult(200, result, { headers: NO_STORE });
    },
  }
);

/**
 * The session this request already carries, if any. Suggestions only need to
 * know *who* is asking, so a resolution failure is read as anonymous: the
 * remedy is a smaller cap, never a failed search.
 */
async function resolveViewerId(): Promise<string | null> {
  try {
    const { user } = await identity.resolveOptional();
    return user?.id ?? null;
  } catch {
    return null;
  }
}
