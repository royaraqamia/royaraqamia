import { authenticateAgentTasks, runAgentTasks } from '@/backend/controllers/agent-tasks';
import { defineRoute } from '@/backend/transport/route';

/**
 * The daily scheduled-run sweep (ADR-0184, #1444). Vercel Cron calls it once a
 * day; `CRON_SECRET` is what authorises it, exactly like the other sweeps.
 *
 * The runner is bounded by the platform's 60-second ceiling, so it claims one
 * row at a time and stops starting model runs before the call would be killed.
 * A run that is killed anyway keeps its lease; the next sweep reaps or retries
 * it, which is why the claim is a lease rather than a flag.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateAgentTasks(request.headers),
    handler: async () => runAgentTasks(),
  }
);
