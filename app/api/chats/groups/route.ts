import { createChatGroup } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      createChatGroup(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
