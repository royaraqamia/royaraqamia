import { scanHistoryRateLimitPolicy } from '@/backend/config/rate-limiter';
import { clearScanHistory, listScanHistory, recordScan } from '@/backend/controllers/scan-history';
import { defineRoute } from '@/backend/transport/route';

/**
 * The scan history (#1430, ADR-0205).
 *
 * Three verbs on one collection: the list the surface draws, the summary the
 * Scanner writes after a code is read, and the member's clear. There is no
 * per-row route: a row is something found again, and deletion is the whole list.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listScanHistory(identity) }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => scanHistoryRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) =>
      recordScan(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'subject', body: 'none', telemetry: 'none' },
  {
    limiters: { subject: (identity) => scanHistoryRateLimitPolicy(identity.userId) },
    handler: async ({ identity, request }) => clearScanHistory(identity, request.headers),
  }
);
