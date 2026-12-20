import { readSession } from '@/backend/controllers/session';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => readSession() }
);
