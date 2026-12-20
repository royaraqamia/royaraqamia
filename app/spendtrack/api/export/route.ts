import { exportExpenses } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => exportExpenses(new URL(request.url).searchParams),
  }
);
