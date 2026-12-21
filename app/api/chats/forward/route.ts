import { forwardChatMessages } from '@/backend/controllers/chat';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/** Forward selected messages to one or more conversations or agent roles. */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, body, request }) =>
      forwardChatMessages(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
