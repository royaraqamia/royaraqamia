import type { NextResponse } from 'next/server';

import { BUNDLED_ORIGIN, isBundledOrigin } from '@/shared/contracts/app-native';

/**
 * The answer a bundled document's read carries (#2505, ADR-0281).
 *
 * The app target serves its documents from `https://localhost`, so a read they
 * make is cross-origin even though it addresses the site. The allowlist is the
 * one bundled origin and no other — no credentials, no wildcard, and `Vary:
 * Origin` so a shared cache never hands the header to a different caller
 * (ADR-0074). A request from the site itself is untouched.
 *
 * This is the reads half of the plan's CORS row. The CSP and the origin
 * derivation for every handler are phase 6's; a handler that draws a screen
 * before that phase lands opts in by wrapping its response here.
 */
export function withBundledOrigin<T extends NextResponse>(response: T, origin: string | null): T {
  if (!isBundledOrigin(origin)) return response;

  response.headers.set('Access-Control-Allow-Origin', BUNDLED_ORIGIN);
  response.headers.append('Vary', 'Origin');
  return response;
}
