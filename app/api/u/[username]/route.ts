import { getCommunityMember } from '@/backend/controllers/community';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

/**
 * One public member profile, for the app's profile screen (#927).
 *
 * The page reads the same member through `loadCommunityMember` in its server
 * component; this is that read as a body on the handle the page already serves,
 * so the app draws the header and posts the visitor sees rather than a second
 * interpretation of the rows. The handle is decoded and validated by the
 * controller before it reaches the loader, and a guest reads it with no session.
 */
type UsernameParams = { username: string };

function defineUsernameRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, UsernameParams, RouteOutcome>
) {
  return defineRoute<F, UsernameParams>(facts, options);
}

export const GET = defineUsernameRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ params }) => getCommunityMember(params.username) }
);
