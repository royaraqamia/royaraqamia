import * as Sentry from '@sentry/nextjs';

import {
  createChatAttachmentSweepService,
  createPdfPreviewBackfillService,
} from '@/backend/config/chat';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import type { BearerIdentity } from '@/backend/transport/authenticated-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

/**
 * The daily attachment sweep: objects the bucket holds that no message claims.
 *
 * It runs on the service role because an orphan has no row and no member to
 * read it through — the one place in chats where staff-side access is the
 * point, and it never looks at a message, only at paths (ADR-0113).
 */
export function authenticateChatAttachmentSweep(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-chat-attachments', userEmail: '' } : null;
}

export async function sweepChatAttachments(): Promise<HttpResult> {
  try {
    const result = await createChatAttachmentSweepService().run();
    if (!result.complete) {
      // The workflow gates on `complete`; this event is the other half of the
      // remainder's alarm, for a manual run that has no workflow to turn red.
      Sentry.captureMessage('chat attachment sweep stopped before the bucket was drained', {
        level: 'warning',
        extra: {
          scanned: result.scanned,
          cursor: result.cursor,
          bucketObjects: result.bucketObjects,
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
        error: error instanceof Error ? error.message : 'تعذّر تنظيف المرفقات',
      },
      { headers: NO_STORE }
    );
  }
}

/** The daily PDF view backfill's cron door. */
export function authenticatePdfPreviewBackfill(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-pdf-previews', userEmail: '' } : null;
}

export async function backfillPdfPreviews(): Promise<HttpResult> {
  try {
    const result = await createPdfPreviewBackfillService().run();
    if (!result.complete) {
      Sentry.captureMessage('PDF view backfill stopped before the capacity was filled', {
        level: 'info',
        extra: {
          scanned: result.scanned,
          cachedFiles: result.cachedFiles,
          pagesCached: result.pagesCached,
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
        error: error instanceof Error ? error.message : 'تعذّر تجهيز معاينات المستندات',
      },
      { headers: NO_STORE }
    );
  }
}
