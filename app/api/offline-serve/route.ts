import { offlineServeRateLimitPolicy } from '@/backend/config/rate-limiter';
import { recordOfflineServe } from '@/backend/controllers/offline-metrics';
import { defineRoute } from '@/backend/transport/route';

/**
 * The service worker's offline-miss beacon (ADR-0074). It is never cached and
 * never read: the answer only tells a maintainer's log query that the worker
 * reported, and the worker deliberately does not await it.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => offlineServeRateLimitPolicy(ip) },
    handler: async ({ body }) => recordOfflineServe(body ?? null),
  }
);
