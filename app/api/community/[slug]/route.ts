import { getCommunityPost } from '@/backend/controllers/community';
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
 * One public post, for the app's post screen (#922).
 *
 * The page reads the same post through `loadCommunityPost` in its server
 * component; this is that read as a body on the slug the page already serves, so
 * the app draws the post the visitor sees rather than a second interpretation of
 * the row. The slug is validated by the controller before it reaches the loader.
 */
export const GET = defineSlugRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ params }) => getCommunityPost(params.slug) }
);
