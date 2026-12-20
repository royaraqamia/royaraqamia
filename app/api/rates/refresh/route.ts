import { authenticateRatesRefresh, refreshRates } from '@/backend/controllers/rates';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateRatesRefresh(request.headers),
    handler: async () => refreshRates(),
  }
);
