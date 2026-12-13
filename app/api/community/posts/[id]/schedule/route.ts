import { schedulePost } from '@/backend/controllers/blogpress';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type IdParams = { id: string };

/** The dynamic segment's type, without losing the facts literal's inference. */
function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) =>
      schedulePost(identity, params.id, (body ?? {}) as Record<string, unknown>),
  }
);
