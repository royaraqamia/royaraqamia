import { listArchivedChatThreads } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * The hub's archive (#2012). The Chats tab hides archived threads; this read is
 * the same rows, so the hub can restore one without a second row shape.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listArchivedChatThreads(identity),
  }
);
