/** The chat-reports contract's values, apart from its schemas. */

import { type ChatConversationKind } from './chat';
import type { ChatReportStatus } from './chat-reports';

/**
 * The frozen reports a member files from a thread, read in the Admin Console
 * (ADR-0113).
 *
 * A report is a snapshot, not a link: `public.chat_reports.snapshot` is built by
 * the database at the moment of reporting and never re-read from
 * `chat_messages`, so the reader draws exactly what staff were shown even after
 * the member deletes their message.
 */
export const CHAT_REPORT_STATUSES = ['open', 'reviewed', 'dismissed'] as const;

export const CHAT_REPORT_STATUS_LABELS: Record<ChatReportStatus, string> = {
  open: 'بانتظار المراجعة',
  reviewed: 'تمت المراجعة',
  dismissed: 'مستبعد',
};

export const CHAT_REPORT_THREAD_KIND_LABELS: Record<ChatConversationKind, string> = {
  direct: 'محادثة مباشرة',
  group: 'مجموعة',
  agent: 'محادثة المساعد',
};
