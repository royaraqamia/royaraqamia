import { updateMcpConnectionTool } from '@/backend/controllers/mcp-marketplace';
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

/** One tool's switch on one connection (ADR-0155, phase 3 / #1224). */
export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, request, body }) =>
      updateMcpConnectionTool(identity, params.id, request.headers, body),
  }
);
