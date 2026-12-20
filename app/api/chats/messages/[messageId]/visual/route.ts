import { getChatMessageVisual } from '@/backend/controllers/chat';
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
 * One message's stored drawing (#2324). A page read ships the marker, not the
 * SVG; the row asks here when it is about to be drawn, and the RLS policy on
 * `chat_messages` decides whether the caller may see the thread it belongs to.
 */
export const GET = defineMessageRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => getChatMessageVisual(identity, params.messageId),
  }
);
