import {
  authenticateChatAttachmentSweep,
  sweepChatAttachments,
} from '@/backend/controllers/chat-attachments';
import { defineRoute } from '@/backend/transport/route';

/** Vercel Cron's daily call; `CRON_SECRET` is what authorises it. */
export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateChatAttachmentSweep(request.headers),
    handler: async () => sweepChatAttachments(),
  }
);
