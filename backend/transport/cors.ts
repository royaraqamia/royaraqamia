import type { NextResponse } from 'next/server';

import { BUNDLED_ORIGIN, isBundledOrigin } from '@/shared/contracts/app-native';

/**
 * The bundled origin's crossing, derived once per request (#2505, #2506).
 *
 * The app target serves its documents from `https://localhost`, so every read
 * and write they make is cross-origin even though it addresses the site. The
 * allowlist is that one origin and no other — no credentials, no wildcard — and
 * `Vary: Origin` so a shared cache never hands the header to a different caller
 * (ADR-0074).
 *
 * The derivation lives in `proxy.ts`, not in each handler (#2506). Phase 3
 * wrapped the three reads one document made; phase 4 adds four surfaces and
 * every endpoint they touch, and the plan's end state was always "derived per
 * origin, not copied" (ADR-0281). A route now opts in by existing: the proxy
 * sees the origin, and the answer carries the header. The same seam answers the
 * preflight a JSON write needs, which is what phase 7's drain depends on.
 *
 * The site's own requests are untouched: no origin header, or an origin other
 * than the bundle's, gets the response exactly as the route wrote it.
 */

/** The methods a bundled document may use against the site's API. */
export const BUNDLED_ALLOWED_METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS';

/**
 * The headers those requests may carry. `authorization` is phase 7's Bearer
 * token; `content-type` is every JSON body the app already sends.
 */
export const BUNDLED_ALLOWED_HEADERS = 'authorization, content-type, last-event-id';

/** How long a browser may cache the preflight answer. */
export const BUNDLED_PREFLIGHT_MAX_AGE_SECONDS = '600';

/** The origin a request carries, when it is the bundled one. */
export function bundledOriginOf(request: Pick<Request, 'headers'>): string | null {
  const origin = request.headers.get('origin');
  return isBundledOrigin(origin) ? BUNDLED_ORIGIN : null;
}

/**
 * The same response, readable by the bundle when the bundle is the caller.
 *
 * `Vary: Origin` is appended rather than set: a route or the framework may
 * already vary on something else, and replacing that list would make a shared
 * cache answer the wrong caller.
 */
export function withBundledCors<T extends NextResponse | Response>(
  request: Pick<Request, 'headers'>,
  response: T
): T {
  const origin = bundledOriginOf(request);
  if (!origin) return response;

  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.append('Vary', 'Origin');
  return response;
}

/**
 * The answer to a bundled preflight, or null when the request is not one.
 *
 * A JSON `POST` is not a simple request: the browser asks first with `OPTIONS`
 * and reads the refusal as a CORS failure, so a route that writes is unreachable
 * from the bundle until this answers. It runs before the app-update gate and the
 * session, because a preflight carries no credentials and must not be refused
 * with `426`.
 */
export function bundledPreflight(request: Pick<Request, 'method' | 'headers'>): Response | null {
  if (request.method !== 'OPTIONS') return null;
  const origin = bundledOriginOf(request);
  if (!origin) return null;

  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': BUNDLED_ALLOWED_METHODS,
      'Access-Control-Allow-Headers': BUNDLED_ALLOWED_HEADERS,
      'Access-Control-Max-Age': BUNDLED_PREFLIGHT_MAX_AGE_SECONDS,
      Vary: 'Origin',
    },
  });
}
