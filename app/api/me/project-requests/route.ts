import { listMyProjectRequests } from '@/backend/controllers/project-requests';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listMyProjectRequests(identity) }
);
