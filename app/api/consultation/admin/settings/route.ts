import { adminSaveSettings } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const PUT = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => adminSaveSettings(identity, body ?? null),
  }
);
