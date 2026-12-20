import { confirmChatAgentAction } from '@/backend/controllers/chat';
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

/**
 * The member's confirmation of one proposal (ADR-0113, #818).
 *
 * Two ids, because the row belongs to a thread: `id` is the conversation the
 * caller opened and `actionId` the proposal in it, and RLS answers a pair that
 * does not belong together as not found. The write itself runs as the caller.
 */
export const POST = defineActionRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, ip, request }) =>
      confirmChatAgentAction(identity, params.id, params.actionId, ip, request.headers),
  }
);
