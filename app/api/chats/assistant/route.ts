import { getChatAssistant, startChatAssistant } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * The assistant thread and the state before it exists.
 *
 * `POST` is idempotent — one thread per member — and is called by the *first
 * message*, not by opening the sheet (#1859). `GET` says whether a provider key
 * is configured and how much of today's allowance is left, and with `?opening=1`
 * also projects the first screen's questions from the tool registry. Neither is
 * an error when the answer is "off" or "spent".
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const opening = request.nextUrl.searchParams.get('opening') === '1';
      const eventId = request.nextUrl.searchParams.get('event') ?? undefined;
      return getChatAssistant(identity, { opening, eventId });
    },
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => startChatAssistant(identity, request.headers),
  }
);
