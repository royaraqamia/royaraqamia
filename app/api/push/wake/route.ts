import { pushWakeRateLimitPolicy, wakeDevices } from '@/backend/controllers/push';
import { defineRoute } from '@/backend/transport/route';

/**
 * The background tier's sync hint (ADR-0059, ADR-0060): a device that just
 * delivered a write asks the server to wake the account's other devices. The
 * answer is not something a caller acts on — the request is best-effort by
 * design, and the receiving devices' own floor is still in place.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => pushWakeRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) =>
      wakeDevices(identity, body ?? {}, request.headers),
  }
);
