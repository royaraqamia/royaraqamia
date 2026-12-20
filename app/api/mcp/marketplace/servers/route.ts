import { searchMcpCatalog } from '@/backend/controllers/mcp-catalog';
import { mcpMarketplaceSearchRateLimitPolicy } from '@/backend/config/rate-limiter';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * One page of the catalogue the marketplace draws (ADR-0155).
 *
 * `?q=` filters the mirror; `?cursor=` pages it. The cursor is opaque and
 * `null` is the last page, exactly as the community feed spells it, so both
 * lists page the same way.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => mcpMarketplaceSearchRateLimitPolicy(ip) },
    handler: async ({ identity, request }) => {
      const { searchParams } = new URL(request.url);
      return searchMcpCatalog(identity, {
        q: searchParams.get('q'),
        cursor: searchParams.get('cursor'),
      });
    },
  }
);
