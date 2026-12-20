import { searchChatMembers } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/** The "new chat" picker's member search: verified members matching `q`. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      searchChatMembers(identity, request.nextUrl.searchParams.get('q')),
  }
);
