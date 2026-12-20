import { avatarUploadRateLimitPolicy } from '@/backend/config/rate-limiter';
import { removeAvatar, uploadAvatar } from '@/backend/controllers/profile';
import { defineRoute } from '@/backend/transport/route';
import { AVATAR_MAX_BYTES } from '@/shared/contracts/users-constants';

export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'multipart', telemetry: 'none' },
  {
    bodyMaxBytes: AVATAR_MAX_BYTES,
    limiters: { subject: (identity) => avatarUploadRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) => uploadAvatar(identity, body, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity, request }) => removeAvatar(identity, request.headers) }
);
