import * as Sentry from '@sentry/nextjs';

import { createScheduledJobHealthService } from '@/backend/config/job-health';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import type { BearerIdentity } from '@/backend/transport/authenticated-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The one reader of the database scheduler's run log. `scheduled-jobs.yml`
 * gates this with `--fail-with-body`, exactly as it gates the app's own jobs:
 * a stale or vanished pg_cron job turns the GitHub job red.
 */
export function authenticateScheduledJobHealth(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-job-health', userEmail: '' } : null;
}

export async function checkScheduledJobHealth(): Promise<HttpResult> {
  try {
    const report = await createScheduledJobHealthService().check();
    if (!report.healthy) {
      Sentry.captureMessage('scheduled jobs are outside their declared intervals', {
        level: 'warning',
        extra: { problems: report.problems },
      });
    }
    return jsonResult(
      report.healthy ? 200 : 503,
      { success: report.healthy, ...report },
      { headers: NO_STORE }
    );
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر فحص المهام المجدولة',
      },
      { headers: NO_STORE }
    );
  }
}
