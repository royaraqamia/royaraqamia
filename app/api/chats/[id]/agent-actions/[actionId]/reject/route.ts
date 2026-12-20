import { rejectChatAgentAction } from '@/backend/controllers/chat';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type ActionParams = { id: string; actionId: string };

function defineActionRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, ActionParams, RouteOutcome>
) {
  return defineRoute<F, ActionParams>(facts, options);
}

/** Declining a proposal (ADR-0113, #818): the row becomes `rejected`, nothing runs. */
export const POST = defineActionRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      rejectChatAgentAction(identity, params.id, params.actionId, request.headers),
  }
);
