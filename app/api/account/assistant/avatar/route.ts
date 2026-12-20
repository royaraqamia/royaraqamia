import { avatarUploadRateLimitPolicy } from '@/backend/config/rate-limiter';
import {
  removeAssistantAvatar,
  uploadAssistantAvatar,
} from '@/backend/controllers/assistant-identity';
import { defineRoute } from '@/backend/transport/route';
import { AVATAR_MAX_BYTES } from '@/shared/contracts/users-constants';

/**
 * `POST|DELETE /api/account/assistant/avatar`: the general assistant's face —
 * the `default` alias of `/api/account/assistant/avatars/[key]` (ADR-0234).
 *
 * The same multipart guard, size ceiling and bucket as `/api/me/avatar`; the
 * difference is which row the public URL is written to. Both answer `no-store`,
 * because the answer carries the member's whole identity back.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'multipart', telemetry: 'none' },
  {
    bodyMaxBytes: AVATAR_MAX_BYTES,
    limiters: { subject: (identity) => avatarUploadRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) =>
      uploadAssistantAvatar(identity, body, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => removeAssistantAvatar(identity, request.headers),
  }
);
