import { avatarUploadRateLimitPolicy } from '@/backend/config/rate-limiter';
import {
  removeAssistantAvatar,
  uploadAssistantAvatar,
} from '@/backend/controllers/assistant-identity';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import { AVATAR_MAX_BYTES } from '@/shared/contracts/users-constants';

/**
 * `POST|DELETE /api/account/assistant/avatars/[key]`: this key's face, in the
 * same bucket and under the same size ceiling as the member's own avatar. The
 * multipart guard is identical to the legacy route; only the row differs.
 */
type KeyParams = { key: string };

function defineKeyRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, KeyParams, RouteOutcome>
) {
  return defineRoute<F, KeyParams>(facts, options);
}

export const POST = defineKeyRoute(
  { who: 'member', limiter: 'subject', body: 'multipart', telemetry: 'none' },
  {
    bodyMaxBytes: AVATAR_MAX_BYTES,
    limiters: { subject: (identity) => avatarUploadRateLimitPolicy(identity.userId) },
    handler: async ({ identity, params, body, request }) =>
      uploadAssistantAvatar(identity, body, request.headers, params.key),
  }
);

export const DELETE = defineKeyRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      removeAssistantAvatar(identity, request.headers, params.key),
  }
);
