import { getCurrency, updateCurrency } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => getCurrency() }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => updateCurrency((body ?? {}) as Record<string, unknown>),
  }
);
