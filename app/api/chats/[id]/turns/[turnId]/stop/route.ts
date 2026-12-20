import { stopChatAgentTurn } from '@/backend/controllers/chat';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type TurnParams = { id: string; turnId: string };

function defineTurnRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, TurnParams, RouteOutcome>
) {
  return defineRoute<F, TurnParams>(facts, options);
}

/** The member's only cancellation: closing a tab or the app is not a stop. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = defineTurnRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      stopChatAgentTurn(identity, params.id, params.turnId, request.headers),
  }
);
