import {
  authenticateScheduledJobHealth,
  checkScheduledJobHealth,
} from '@/backend/controllers/job-health';
import { defineRoute } from '@/backend/transport/route';

/** The database scheduler's heartbeat, authorised like every other sweep. */
export const runtime = 'nodejs';

export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateScheduledJobHealth(request.headers),
    handler: async () => checkScheduledJobHealth(),
  }
);
