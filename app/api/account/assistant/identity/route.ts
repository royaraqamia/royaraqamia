import {
  readAssistantIdentity,
  resetAssistantIdentity,
  saveAssistantIdentity,
} from '@/backend/controllers/assistant-identity';
import { defineRoute } from '@/backend/transport/route';

/**
 * `GET /api/account/assistant/identity`: the general assistant's identity — the
 * `default` alias of `/api/account/assistant/identities/[key]` (ADR-0234). Old
 * clients keep working; specialists use the keyed route.
 *
 * `PUT` replaces it with the fields the page holds; `DELETE` deletes that row
 * and answers the deployment's default. All three answer `no-store`: a name
 * belongs to one member.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => readAssistantIdentity(identity) }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      saveAssistantIdentity(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => resetAssistantIdentity(identity, request.headers),
  }
);
