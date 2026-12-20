import { createExpense, getExpenses } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => getExpenses(new URL(request.url).searchParams),
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => createExpense((body ?? {}) as Record<string, unknown>),
  }
);
