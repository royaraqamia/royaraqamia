import { broadcastMessage } from '@/backend/controllers/broadcast';
import { adminEmailBroadcastRateLimitPolicy } from '@/backend/config/rate-limiter';
import { defineRoute } from '@/backend/transport/route';

/**
 * The Admin Console's announcement send. The email channel's one-per-admin
 * ceiling is the descriptor's `subject` (#2470), keyed on the admin's address.
 */
export const POST = defineRoute(
  { who: 'admin', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: {
      subject: (identity) => adminEmailBroadcastRateLimitPolicy(identity.userEmail || 'unknown'),
    },
    handler: async ({ identity, body }) =>
      broadcastMessage(identity, (body ?? {}) as Record<string, unknown>),
  }
);
