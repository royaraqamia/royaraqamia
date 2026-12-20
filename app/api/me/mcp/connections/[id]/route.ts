import {
  disconnectMcpConnection,
  getMcpConnection,
  updateMcpConnection,
} from '@/backend/controllers/mcp-marketplace';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const runtime = 'nodejs';

/**
 * One connection: the post-connect screen's read, its three switches, and the
 * disconnect (ADR-0155, phase 3 / #1224).
 *
 * An id the member does not hold is a 404 from the controller, not an empty
 * answer: the screen shows its own "this app is not connected" state.
 */
export const GET = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => getMcpConnection(identity, params.id),
  }
);

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, request, body }) =>
      updateMcpConnection(identity, params.id, request.headers, body),
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      disconnectMcpConnection(identity, params.id, request.headers),
  }
);
