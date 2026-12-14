import { NextRequest } from 'next/server';
import { toNextResponse } from '@/backend/transport/http-result';
import { getClientIp } from '@/backend/transport/http';
import { recordAppPerf } from '@/backend/controllers/app-perf';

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
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  return toNextResponse(await recordAppPerf(body, getClientIp(req)));
}
