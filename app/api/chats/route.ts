import { listChatThreads, startChat } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      listChatThreads(identity, request.nextUrl.searchParams),
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      startChat(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
