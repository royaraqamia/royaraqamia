import { NextRequest, NextResponse } from 'next/server';
import { toNextResponse } from '@/backend/transport/http-result';
import { getClientIp } from '@/backend/transport/http';
import { recordAppPerf } from '@/backend/controllers/app-perf';
import { BUNDLED_ORIGIN, isBundledOrigin } from '@/shared/contracts/app-native';

/**
 * The client's launch and tap beacon (#487). It is never cached and never read:
 * the answer only tells a maintainer's log query that the record was accepted,
 * and the client deliberately does not await it.
 *
 * The bundled app answers from `https://localhost`, so its report is a
 * cross-origin POST and the preflight has to be answered. The allowlist is the
 * one bundled origin and no other, no credentials are accepted, and the
 * response carries no cacheable state: the beacon is telemetry, not an endpoint
 * a page may read (ADR-0074, ADR-0284).
 */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': BUNDLED_ORIGIN,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '600',
  Vary: 'Origin',
};

function withCors(response: NextResponse, origin: string | null): NextResponse {
  if (!isBundledOrigin(origin)) return response;
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

/** The preflight the bundled origin's `fetch` sends before its JSON body. */
export function OPTIONS(req: NextRequest) {
  return withCors(new NextResponse(null, { status: 204 }), req.headers.get('origin'));
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  const body = await req.json().catch(() => null);
  return withCors(toNextResponse(await recordAppPerf(body, getClientIp(req))), origin);
}
