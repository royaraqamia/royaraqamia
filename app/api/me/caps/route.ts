import { getMyCaps } from '@/backend/controllers/plans';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => getMyCaps(identity) }
);
