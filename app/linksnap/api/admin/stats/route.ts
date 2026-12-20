import { getSystemStats } from '@/backend/controllers/linksnap';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request }) => getSystemStats(request.headers.get('Authorization')),
  }
);
