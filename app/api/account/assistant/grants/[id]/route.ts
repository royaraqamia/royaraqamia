import { revokeAgentTool } from '@/backend/controllers/agent-tool-grants';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

/**
 * `DELETE /api/account/assistant/grants/[id]`: revoke one live grant. The next
 * turn reads a live grant before a tool runs, so the revocation stops the next
 * call (ADR-0180 decision 2, #1438).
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
      revokeAgentTool(identity, params.id, request.headers),
  }
);
