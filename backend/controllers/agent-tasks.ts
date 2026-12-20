import * as Sentry from '@sentry/nextjs';

import { createAgentTaskRunnerService } from '@/backend/config/agent-tasks';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import type { BearerIdentity } from '@/backend/transport/authenticated-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The HTTP fallback for the scheduled-run drain (ADR-0184, #1444; #2676).
 *
 * It is called with `CRON_SECRET`, like every other sweep, and the long-lived
 * turn worker runs the same runner continuously. A deployment whose operator
 * flag is set answers with `paused: true` and claims nothing; the member's stop
 * is read inside the claim itself, so it costs no row here. The response also
 * carries the due backlog at the start and end of the tick so the workflow can
 * turn a queue the worker did not drain red.
 */
export function authenticateAgentTasks(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-agent-tasks', userEmail: '' } : null;
}

export async function runAgentTasks(): Promise<HttpResult> {
  try {
    const result = await createAgentTaskRunnerService().run();
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر تشغيل المهام المجدولة',
      },
      { headers: NO_STORE }
    );
  }
}
