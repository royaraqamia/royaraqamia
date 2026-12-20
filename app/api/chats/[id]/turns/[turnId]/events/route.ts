import { streamChatTurnEvents } from '@/backend/controllers/chat';
import {
  defineStreamRoute,
  type RouteFacts,
  type RouteOutcome,
  type StreamRouteOptions,
} from '@/backend/transport/route';

type TurnParams = { id: string; turnId: string };

function defineTurnEventsRoute<const F extends RouteFacts>(
  facts: F,
  options: StreamRouteOptions<F, TurnParams, RouteOutcome>
) {
  return defineStreamRoute<F, TurnParams>(facts, options);
}

/**
 * The durable event stream (ADR-0233 decision 3).
 *
 * `Last-Event-ID` or `?after=` is the replay cursor. The route sends what the
 * reader missed and then tails until the turn settles, so a reopened thread
 * never sits on an empty stream and a reconnect never starts a second turn.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export const GET = defineTurnEventsRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      streamChatTurnEvents(
        identity,
        params.id,
        params.turnId,
        request.headers,
        request.nextUrl.searchParams.get('after') ?? undefined
      ),
  }
);

/**
 * The app's stream transport issues a POST with an empty body. The cursor still
 * travels in `?after=`, so a reconnected app replays from where it stopped.
 */
export const POST = defineTurnEventsRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      streamChatTurnEvents(
        identity,
        params.id,
        params.turnId,
        request.headers,
        request.nextUrl.searchParams.get('after') ?? undefined
      ),
  }
);
