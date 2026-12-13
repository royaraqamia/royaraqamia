import { recordPostView } from '@/backend/controllers/community';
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
 * One view on one post (#1573). The address is the visitor's, read from the
 * trusted edge, and the controller decides whether the row already counted it.
 */
export const POST = defineSlugRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ params, ip }) => recordPostView(params.slug, ip) }
);
