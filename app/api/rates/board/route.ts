import { getRatesBoard } from '@/backend/controllers/rates';
import { toNextResponse } from '@/backend/transport/http-result';
import { defineStreamRoute } from '@/backend/transport/route';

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
 * The bundled app's document reads it from `https://localhost`; the crossing is
 * derived once in `proxy.ts` (#2506, `backend/transport/cors`).
 */
export const GET = defineStreamRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => {
      const response = toNextResponse(await getRatesBoard());
      response.headers.set(
        'Cache-Control',
        'public, max-age=0, s-maxage=300, stale-while-revalidate=600'
      );
      return response;
    },
  }
);
