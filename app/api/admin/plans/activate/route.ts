import { activateUserPlan } from '@/backend/controllers/plans-admin';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => activateUserPlan(identity, body),
  }
);
