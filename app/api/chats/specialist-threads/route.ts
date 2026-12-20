import { startSpecialistChat } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * One thread under a catalogue key (#2012). The general assistant keeps
 * `POST /api/chats/assistant`; this route starts a hired specialist and answers
 * the id the hub navigates to.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      startSpecialistChat(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
