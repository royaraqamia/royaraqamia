import { deleteChatDraft, getChatDraft, saveChatDraft } from '@/backend/controllers/chat-drafts';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

/** One composer's unsent words, shared by the member's devices. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      getChatDraft(identity, request.nextUrl.searchParams.get('scope')),
  }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, body, request }) =>
      saveChatDraft(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      deleteChatDraft(identity, request.nextUrl.searchParams.get('scope'), request.headers),
  }
);
