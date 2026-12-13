import { editPostComment, removePostComment } from '@/backend/controllers/community';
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

/** Edit one comment the caller wrote (#1573). */
export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) => editPostComment(identity, params.id, body),
  }
);

/** Tombstone one comment the caller wrote, and answer the new count (#1573). */
export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => removePostComment(identity, params.id),
  }
);
