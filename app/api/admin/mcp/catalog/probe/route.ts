import { probeMcpCatalogRow } from '@/backend/controllers/mcp-catalog';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * Measure one catalogue row now (ADR-0162). The row name travels in the body
 * because a registry name carries a slash.
 */
export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => probeMcpCatalogRow(identity, body),
  }
);
