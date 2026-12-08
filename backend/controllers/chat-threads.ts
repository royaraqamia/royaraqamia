import * as Sentry from '@sentry/nextjs';

import { createChatThreadSweepService } from '@/backend/config/chat';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The daily sweep of empty assistant threads: a row a failed first send minted
 * and never filled. It runs on the service role because no member can see the
 * row — both list reads refuse it and the cap excludes it (ADR-0242's
 * amendment) — and it deletes nothing another row depends on.
 *
 * The cutoff is a day, not a grace period for the UI: a first send lives for
 * seconds, so a day-old empty thread is abandoned work, never work in flight.
 */
export async function sweepChatThreads(headers: Headers): Promise<HttpResult> {
  if (!isCronAuthorized(headers)) {
    return jsonResult(401, { success: false, error: 'غير مصرح' }, { headers: NO_STORE });
  }

  try {
    const result = await createChatThreadSweepService().run();
    if (!result.complete) {
      // The workflow gates on `complete`; this event is the other half of the
      // remainder's alarm, for a manual run that has no workflow to turn red.
      Sentry.captureMessage('chat thread sweep stopped before the empty rows were drained', {
        level: 'warning',
        extra: { deleted: result.deleted, cutoff: result.cutoff },
      });
    }
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر تنظيف المحادثات',
      },
      { headers: NO_STORE }
    );
  }
}
