import { previewChat } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      previewChat(identity, request.nextUrl.searchParams.get('to')),
  }
);
