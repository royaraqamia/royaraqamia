import { deleteChatMessage, editChatMessage } from '@/backend/controllers/chat';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type MessageParams = { messageId: string };

function defineMessageRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, MessageParams, RouteOutcome>
) {
  return defineRoute<F, MessageParams>(facts, options);
}

/**
 * A message is addressed by its own id, not by its thread: the id is unique,
 * and the RLS policy is what decides whether the caller may touch it. Naming
 * the conversation in the path would only repeat a fact the row already holds.
 */
export const PATCH = defineMessageRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, params, body, request }) =>
      editChatMessage(
        identity,
        params.messageId,
        (body ?? {}) as Record<string, unknown>,
        request.headers
      ),
  }
);

export const DELETE = defineMessageRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      deleteChatMessage(identity, params.messageId, request.headers),
  }
);
