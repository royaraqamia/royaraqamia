import {
  authenticateCodingRunner,
  codingBearerToken,
  getRunnerTask,
} from '@/backend/controllers/coding';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** No session: the task-scoped bearer in Authorization is the only credential. */
export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateCodingRunner(request.headers),
    handler: async ({ request }) => getRunnerTask(codingBearerToken(request.headers) ?? ''),
  }
);
