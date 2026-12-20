import { importExpenses } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => importExpenses((body ?? {}) as Record<string, unknown>),
  }
);
