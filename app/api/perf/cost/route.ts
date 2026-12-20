import { authenticatePerfCost, getQueryCostReport } from '@/backend/controllers/perf-cost';
import { defineRoute } from '@/backend/transport/route';

/** The dashboard's read of the bounded query-cost and origin series. */
export const runtime = 'nodejs';

export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticatePerfCost(request.headers),
    handler: async ({ request }) => getQueryCostReport(new URL(request.url).searchParams),
  }
);
