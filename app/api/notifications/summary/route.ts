import { listNotificationsWithCount } from '@/backend/controllers/notifications';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => listNotificationsWithCount() }
);
