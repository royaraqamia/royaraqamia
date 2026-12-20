import { listNotifications, markAllNotificationsRead } from '@/backend/controllers/notifications';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => listNotifications() }
);

export const PATCH = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => markAllNotificationsRead() }
);
