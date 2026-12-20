import { homeServicesRateLimitPolicy } from '@/backend/config/rate-limiter';
import { listHomeServices, replaceHomeServices } from '@/backend/controllers/home-services';
import { defineRoute } from '@/backend/transport/route';

/** The apps the caller keeps on the homepage, in tab order (ADR-0143). */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listHomeServices(identity) }
);

/** Replace the whole ordered set; the body is the strip's state. */
export const PUT = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => homeServicesRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) =>
      replaceHomeServices(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
