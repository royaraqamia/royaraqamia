import { listMyRetainers } from '@/backend/controllers/retainers';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listMyRetainers(identity) }
);
