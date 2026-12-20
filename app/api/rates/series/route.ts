import { getRateSeries } from '@/backend/controllers/rates';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => getRateSeries(new URL(request.url).searchParams),
  }
);
