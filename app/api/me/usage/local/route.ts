import { localUsageRateLimitPolicy, reportLocalUsage } from '@/backend/controllers/plans';
import { defineRoute } from '@/backend/transport/route';

/**
 * POST /api/me/usage/local — reconciliation of the counters a device keeps
 * itself (ADR-0075). It spends the account's allowance for actions that already
 * happened offline; the client event id is what makes a retry free.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => localUsageRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body }) => reportLocalUsage(identity, body ?? null),
  }
);
