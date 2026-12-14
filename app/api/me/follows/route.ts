import { listOwnFollows } from '@/backend/loaders/follows';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

/**
 * The caller's own follower or following list, for the app's two list screens
 * (#2506).
 *
 * Private by construction, exactly like the pages beside it: the list is read
 * for the authenticated caller and never for the handle in the address, so there
 * is no `?handle=` parameter to tamper with. The page compares the returned
 * handle with its URL and answers not-found for a mismatched one; the app does
 * the same comparison on the device.
 *
 * `door: 'either'` because the bundled app has no site cookie jar: phase 7
 * authenticates its reads with a Bearer token, and this is one of the reads that
 * seam exists for. The answer is `no-store` — it is one member's graph.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request, identity }) => {
      const params = request.nextUrl.searchParams;
      const kind = params.get('kind') === 'following' ? 'following' : 'followers';
      const raw = Number(params.get('page'));
      const page = Number.isInteger(raw) && raw >= 1 ? Math.min(raw, 1000) : 1;

      const data = await listOwnFollows(identity.userId, kind, page);
      if (!data) {
        return jsonResult(404, { success: false, error: 'عضو غير موجود.' }, { headers: NO_STORE });
      }

      return jsonResult(200, { success: true, kind, ...data }, { headers: NO_STORE });
    },
  }
);
