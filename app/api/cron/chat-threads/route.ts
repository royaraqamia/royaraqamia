import { authenticateChatThreadSweep, sweepChatThreads } from '@/backend/controllers/chat-threads';
import { defineRoute } from '@/backend/transport/route';

/** The daily call; `CRON_SECRET` is what authorises it. */
export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateChatThreadSweep(request.headers),
    handler: async () => sweepChatThreads(),
  }
);
