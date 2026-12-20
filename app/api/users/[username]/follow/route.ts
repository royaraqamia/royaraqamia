import {
  followMember,
  followWriteRateLimitPolicy,
  getFollowState,
  unfollowMember,
} from '@/backend/controllers/follows';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type UsernameParams = { username: string };

function defineUsernameRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, UsernameParams, RouteOutcome>
) {
  return defineRoute<F, UsernameParams>(facts, options);
}

/**
 * Follow and unfollow, addressed by the handle the profile route already uses.
 *
 * One file for both methods because they are one intent with two directions:
 * the client decodes the same `FollowToggleResponse` either way, and the
 * controller is the only place that knows which way is a write.
 *
 * The `GET` is the app's half of the same body: the site renders the viewer's
 * standing on the server, so no browser asks for it, but the app draws its own
 * header and has no render to draw it from.
 *
 * Handles may be Arabic, so the segment is percent-decoded before it is
 * validated - the same form every `/u/` link on the site produces.
 */
export const GET = defineUsernameRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) =>
      getFollowState(identity, decodeHandle(params.username)),
  }
);

export const POST = defineUsernameRoute(
  { who: 'member', limiter: 'subject', body: 'none', telemetry: 'none' },
  {
    limiters: { subject: (identity) => followWriteRateLimitPolicy(identity.userId) },
    handler: async ({ identity, params, request }) =>
      followMember(identity, decodeHandle(params.username), request.headers),
  }
);

export const DELETE = defineUsernameRoute(
  { who: 'member', limiter: 'subject', body: 'none', telemetry: 'none' },
  {
    limiters: { subject: (identity) => followWriteRateLimitPolicy(identity.userId) },
    handler: async ({ identity, params, request }) =>
      unfollowMember(identity, decodeHandle(params.username), request.headers),
  }
);

function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
