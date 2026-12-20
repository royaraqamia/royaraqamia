import { createAssistantChat } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * `POST /api/chats/assistant/new`: an empty general-assistant thread.
 *
 * The draft screen mints it only when the first message carries files, because
 * the bucket policy reads the conversation id from the upload path. The row is
 * invisible to the list reads and the cap until its first message lands
 * (ADR-0242, amended). Specialists already create a new thread per start in
 * `POST /api/chats/specialist-threads`.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => createAssistantChat(identity, request.headers),
  }
);
