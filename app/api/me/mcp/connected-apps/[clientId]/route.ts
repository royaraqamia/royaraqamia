import { disconnectMcpConnectedApp } from '@/backend/controllers/mcp-connected-apps';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type ClientIdParams = { clientId: string };

function defineClientIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, ClientIdParams, RouteOutcome>
) {
  return defineRoute<F, ClientIdParams>(facts, options);
}

/** Disconnect one connected MCP client. */
export const DELETE = defineClientIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      disconnectMcpConnectedApp(identity, params.clientId, request.headers),
  }
);
