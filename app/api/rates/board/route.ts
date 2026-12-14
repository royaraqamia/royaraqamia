import type { NextRequest } from 'next/server';
import { getRatesBoard } from '@/backend/controllers/rates';
import { withBundledOrigin } from '@/backend/transport/cors';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The rates board, for the app (#658).
 *
 * The page reads the same board through `loadRatesBoard`; this route is that
 * read as a body, so the app's converter is fed by the numbers a visitor sees in
 * the browser rather than by a second interpretation of the database.
 *
 * `s-maxage` is for the edge, not the browser: a poller revalidates every time
 * (`max-age=0`), while Cloudflare may answer repeats for five minutes. The
 * board moves on a daily refresh, so five minutes of staleness is a number the
 * page is already willing to show (ADR-0175).
 *
 * The bundled app's document reads it from `https://localhost`, so the answer
 * names that origin when it is the one asking (#2505, `backend/transport/cors`).
 */
export async function GET(request: NextRequest) {
  const response = toNextResponse(await getRatesBoard());
  response.headers.set(
    'Cache-Control',
    'public, max-age=0, s-maxage=300, stale-while-revalidate=600'
  );
  return withBundledOrigin(response, request.headers.get('origin'));
}
