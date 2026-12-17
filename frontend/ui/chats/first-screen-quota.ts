import { CHAT_ATTACHMENT_QUOTA_BYTES } from '@/shared/contracts/chat-constants';
import type { ChatAttachmentQuota } from '@/shared/contracts/chat';

/**
 * The first screen's field checks files locally; the server still enforces the
 * member's real quota on the message itself. No thread exists to read a quota
 * from yet, so the field uses the deployment's ceiling before the first send.
 *
 * Shared by the floating panel and the assistant draft: both draw the thread's
 * composer before the thread that owns its quota exists (#1859, ADR-0242's
 * amendment).
 */
export const FIRST_SCREEN_QUOTA: ChatAttachmentQuota = {
  fileBytes: CHAT_ATTACHMENT_QUOTA_BYTES,
  today: { usedBytes: 0, limitBytes: CHAT_ATTACHMENT_QUOTA_BYTES },
  total: { usedBytes: 0, limitBytes: CHAT_ATTACHMENT_QUOTA_BYTES },
  project: { usedBytes: 0, limitBytes: CHAT_ATTACHMENT_QUOTA_BYTES },
};
