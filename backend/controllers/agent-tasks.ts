import * as Sentry from '@sentry/nextjs';

import { createAgentTaskRunnerService } from '@/backend/config/agent-tasks';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The daily scheduled-run sweep (ADR-0184, #1444).
 *
 * It is called with `CRON_SECRET`, like every other sweep, and it is the only
 * caller of the runner. A deployment whose operator flag is set answers with
 * `paused: true` and claims nothing; the member's stop is read inside the claim
 * itself, so it costs no row here.
 */
export async function runAgentTasks(headers: Headers): Promise<HttpResult> {
  if (!isCronAuthorized(headers)) {
    return jsonResult(401, { success: false, error: 'غير مصرح' }, { headers: NO_STORE });
  }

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
