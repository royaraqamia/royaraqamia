import {
  authenticateMcpCatalogAgent,
  runMcpCatalogAgent,
} from '@/backend/controllers/mcp-catalog-agent';
import { defineRoute } from '@/backend/transport/route';

/**
 * The catalogue agent's door (#1293): called by
 * `.github/workflows/mcp-catalog-agent.yml` with `MCP_CATALOG_AGENT_TOKEN`.
 *
 * Only `POST` exists. A method with no export is refused by the framework, which
 * is the verb allowlist's first half; the schema's discriminated union is the
 * second.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateMcpCatalogAgent(request.headers),
    handler: async ({ body }) => runMcpCatalogAgent(body),
  }
);
