import { appFailureRateLimitPolicy } from '@/backend/config/rate-limiter';
import { recordAppFailure } from '@/backend/controllers/app-failures';
import { defineRoute } from '@/backend/transport/route';

/**
 * The app's own failure report (#667). Never cached and never read: the answer
 * only tells the app its report was accepted, and the app does not await it.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => appFailureRateLimitPolicy(ip) },
    handler: async ({ body }) => recordAppFailure(body ?? null),
  }
);
