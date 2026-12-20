import { submitNewsSourceRequest } from '@/backend/controllers/news';
import { newsSourceRequestRateLimitPolicy } from '@/backend/config/rate-limiter';
import { defineRoute } from '@/backend/transport/route';

/**
 * Files a link for the resolver. The reader's list of what they filed is the
 * same one list `/api/me/news-private-sources` answers (ADR-0130).
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => newsSourceRequestRateLimitPolicy(identity.userId) },
    handler: async ({ identity, request, body }) =>
      submitNewsSourceRequest(identity, request.headers, body ?? {}),
  }
);
