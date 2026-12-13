import { grantTurnTopup } from '@/backend/controllers/plans-admin';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => grantTurnTopup(identity, body),
  }
);
