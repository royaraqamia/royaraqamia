import { revokeAgentConsoleGrant } from '@/backend/controllers/agent-console-admin';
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

/** The only member-owned row the console may write: revoking one live grant. */
export const DELETE = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => revokeAgentConsoleGrant(identity, params.id),
  }
);
