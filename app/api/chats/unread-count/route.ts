import { getChatUnreadCount } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * The Chats tab badge's own read. The bell's page asks for this number without
 * opening the list, so a member who never opens Chats pays one aggregate
 * instead of a full conversation read (#1803).
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => getChatUnreadCount(identity),
  }
);
