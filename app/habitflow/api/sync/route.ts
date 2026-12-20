import { getHabitSync } from '@/backend/controllers/habitflow';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => getHabitSync(new URL(request.url).searchParams),
  }
);
