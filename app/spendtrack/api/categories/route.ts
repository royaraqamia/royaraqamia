import { createCategory } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => createCategory((body ?? {}) as Record<string, unknown>),
  }
);
