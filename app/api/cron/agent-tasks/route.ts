import { authenticateAgentTasks, runAgentTasks } from '@/backend/controllers/agent-tasks';
import { defineRoute } from '@/backend/transport/route';

/**
 * The HTTP fallback sweep (ADR-0184, #1444; #2676). The long-lived turn worker
 * drains the queue continuously; this route is called once a day by
 * `.github/workflows/scheduled-jobs.yml` as a fallback and backlog check.
 * `CRON_SECRET` is what authorises it, exactly like the other sweeps.
 *
 * The runner is bounded by the platform's 60-second ceiling, so it drains due
 * reminders first and only starts a model run while there is time for it. A run
 * that is killed anyway keeps its lease; the next tick reaps or retries it,
 * which is why the claim is a lease rather than a flag.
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
