import { setPostLike } from '@/backend/controllers/community';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type SlugParams = { slug: string };

/** The dynamic segment's type, without losing the facts literal's inference. */
function defineSlugRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, SlugParams, RouteOutcome>
) {
  return defineRoute<F, SlugParams>(facts, options);
}

/**
 * One member's like on one post (#1573).
 *
 * `PUT` because the body carries the state wanted, not a toggle: a retried
 * request settles on the same state instead of flipping it back.
 */
export const PUT = defineSlugRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) => setPostLike(identity, params.slug, body),
  }
);
