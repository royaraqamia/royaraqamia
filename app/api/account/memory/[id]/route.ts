import { editAgentMemory, forgetAgentMemory } from '@/backend/controllers/account-memory';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

/**
 * One fact (ADR-0182 decision 6, #1428): `PATCH` edits its text or kind,
 * `DELETE` forgets it — the row and its vector in one transaction.
 */
type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body, request }) =>
      editAgentMemory(
        identity,
        params.id,
        (body ?? {}) as Record<string, unknown>,
        request.headers
      ),
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      forgetAgentMemory(identity, params.id, request.headers),
  }
);
