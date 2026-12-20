import { startMcpConnection } from '@/backend/controllers/mcp-marketplace';
import { mcpMarketplaceStartRateLimitPolicy } from '@/backend/config/rate-limiter';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * Starts an outbound connection and answers the authorize URL the member is sent
 * to (ADR-0155).
 *
 * It answers a URL rather than redirecting: the browser's own turn to leave is a
 * navigation the client makes deliberately, and a 302 from a fetch would be
 * followed by the wrong actor.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => mcpMarketplaceStartRateLimitPolicy(ip) },
    handler: async ({ identity, request, body }) =>
      startMcpConnection(identity, request.headers, body),
  }
);
