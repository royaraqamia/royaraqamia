import { blockChatUser, listBlockedChatUsers } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listBlockedChatUsers(identity),
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      blockChatUser(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
