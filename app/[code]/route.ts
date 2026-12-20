import { after } from 'next/server';
import { redirectShortCode } from '@/backend/controllers/linksnap';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type CodeParams = { code: string };

function defineCodeRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, CodeParams, RouteOutcome>
) {
  return defineRoute<F, CodeParams>(facts, options);
}

export const GET = defineCodeRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request, params }) => {
      const headers = request.headers;
      const ipCountry = headers.get('x-vercel-ip-country') || headers.get('cf-ipcountry') || null;

      return redirectShortCode(
        params.code,
        {
          referrer: headers.get('referer') || null,
          userAgent: headers.get('user-agent') || null,
          ipCountry,
        },
        // The click write and the owner notification are off the redirect path.
        // `after()` keeps the instance alive until they settle; a bare
        // fire-and-forget promise can be cut off when the response is sent, which
        // silently loses click analytics.
        (promise) => after(() => promise)
      );
    },
  }
);
