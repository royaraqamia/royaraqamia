import { listAssistantIdentities } from '@/backend/controllers/assistant-identity';
import { defineRoute } from '@/backend/transport/route';

/**
 * `/api/account/assistant/identities`: every name and face this member chose,
 * keyed by assistant key. One read serves the hub, the Chats list and the thread
 * headers; the single-key route below it owns the writes. Never cached.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listAssistantIdentities(identity) }
);
