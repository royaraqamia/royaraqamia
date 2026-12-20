import { forgetConversationMemory } from '@/backend/controllers/account-memory';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

/**
 * `DELETE /api/chats/[id]/memory`: "forget this conversation" (ADR-0182
 * decision 6, #1428). It forgets the thread-scoped facts of this conversation
 * and their embeddings; the thread, its messages and its summary are untouched.
 */
type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      forgetConversationMemory(identity, params.id, request.headers),
  }
);
