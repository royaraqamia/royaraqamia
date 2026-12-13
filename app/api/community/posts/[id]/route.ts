import { deletePost, updatePost } from '@/backend/controllers/blogpress';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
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
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, params, body }) =>
      updatePost(identity, params.id, (body ?? {}) as Record<string, unknown>),
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    // An Outbox replay carries the logical delete time; an online delete sends
    // nothing and the delete is stamped with the server clock.
    handler: async ({ identity, params, body }) =>
      deletePost(identity, params.id, body as Record<string, unknown> | null),
  }
);
