import { communitySearchRateLimitPolicy } from '@/backend/config/rate-limiter';
import { createFollowsService } from '@/backend/config/follows';
import { loadFollowingFeed, resolveFollowingSession } from '@/backend/loaders/following-feed';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { COMMUNITY_PAGE_SIZE } from '@/app/community/_components/constants';
import { CommunityIndexQuerySchema } from '@/shared/contracts/community';

/**
 * The personal feed page: my posts plus my followees', one keyset page.
 *
 * `no-store`, because the answer is about the caller. The public hub keeps
 * `/api/community/index` - the same shape, cached, one document for every
 * visitor - so neither route has to guess which of the two it is being asked
 * for. Both clients read this one when a member is signed in, which is what
 * keeps the app's feed and the page's feed the same rows.
 *
 * `who: 'public'` is the decision, not a gap: a guest may call it and reads the
 * public rows, and a member's cookie personalizes the same answer. The
 * descriptor states the credential a caller must have — none — and the handler
 * states what it does with an identity when one is there (#2470).
 *
 * The query and cursor are bounded before the database round trip, for the same
 * reason the public route bounds them: they are attacker-controlled strings.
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

      const session = await resolveFollowingSession();
      const { posts, nextCursor, signedIn } = await loadFollowingFeed(
        session,
        parsed.data.cursor,
        parsed.data.q,
        COMMUNITY_PAGE_SIZE
      );

      // The empty feed's sentence differs between a member who follows nobody
      // and one whose followees published nothing, and the app target has no
      // server render to compute it from (#2506). The page reads the same count
      // through the same service; the number rides the answer it belongs to.
      const followingCount = session
        ? await createFollowsService()
            .countsOf(session.userId)
            .then((counts) => counts.following)
        : 0;

      return jsonResult(
        200,
        { posts, nextCursor, signedIn, followingCount },
        { headers: NO_STORE }
      );
    },
  }
);
