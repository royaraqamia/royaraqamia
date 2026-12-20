import { appPerfRateLimitPolicy } from '@/backend/config/rate-limiter';
import { recordAppPerf } from '@/backend/controllers/app-perf';
import { defineRoute } from '@/backend/transport/route';

/**
 * The client's launch and tap beacon (#487). It is never cached and never read:
 * the answer only tells a maintainer's log query that the record was accepted,
 * and the client deliberately does not await it.
 *
 * The bundled origin's CORS and preflight are derived once in `proxy.ts`
 * (`backend/transport/cors.ts`, #2508): the route writes none of the allowlist
 * itself, so the beacon, the API reads and the future writes answer the same
 * origin with the same headers (ADR-0281). No credentials are accepted and the
 * response carries no cacheable state: the beacon is telemetry, not an endpoint
 * a page may read (ADR-0074, ADR-0284).
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => appPerfRateLimitPolicy(ip) },
    handler: async ({ body }) => recordAppPerf(body ?? null),
  }
);
