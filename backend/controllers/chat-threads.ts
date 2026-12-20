import * as Sentry from '@sentry/nextjs';

import { createChatThreadSweepService } from '@/backend/config/chat';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import type { BearerIdentity } from '@/backend/transport/authenticated-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The daily sweep of empty assistant threads and expired composer drafts: a
 * row a failed first send minted and never filled, and the unsent words a
 * member left behind a month ago. It runs on the service role because no
 * member can see either row — both list reads refuse the thread and the cap
 * excludes it (ADR-0242's amendment) — and it deletes nothing another row
 * depends on.
 *
 * The cutoff is a day for a thread, not a grace period for the UI: a first send
 * lives for seconds, so a day-old empty thread is abandoned work, never work in
 * flight. A draft is the exception: it keeps its thread alive for its own
 * thirty-day life.
 */
export function authenticateChatThreadSweep(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-chat-threads', userEmail: '' } : null;
}

export async function sweepChatThreads(): Promise<HttpResult> {
  try {
    const result = await createChatThreadSweepService().run();
    if (!result.complete) {
      // The workflow gates on `complete`; this event is the other half of the
      // remainder's alarm, for a manual run that has no workflow to turn red.
      Sentry.captureMessage('chat thread sweep stopped before the empty rows were drained', {
        level: 'warning',
        extra: {
          deleted: result.deleted,
          draftsDeleted: result.draftsDeleted,
          cutoff: result.cutoff,
        },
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
