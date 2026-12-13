import { broadcastAnnouncement } from '@/backend/controllers/notifications';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) =>
      broadcastAnnouncement(identity, (body ?? {}) as Record<string, unknown>),
  }
);
