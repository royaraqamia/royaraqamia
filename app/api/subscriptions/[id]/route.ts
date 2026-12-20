import { updateSubscriptionRequest } from '@/backend/controllers/subscriptions';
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

export const PATCH = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) =>
      updateSubscriptionRequest(identity, params.id, body ?? null),
  }
);
