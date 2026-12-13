import { listMcpCatalogForAdmin, updateMcpCatalogRow } from '@/backend/controllers/mcp-catalog';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * The Admin Console's takedown list (ADR-0155, phase 2 / #1223).
 *
 * One collection, no per-row path: a registry name carries a slash
 * (`com.supabase/mcp`), and a dynamic segment holding one is a route that works
 * in a test and 404s through a proxy. The row to edit travels in the body.
 */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      listMcpCatalogForAdmin(identity, {
        q: request.nextUrl.searchParams.get('q'),
        cursor: request.nextUrl.searchParams.get('cursor'),
      }),
  }
);

export const PATCH = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => updateMcpCatalogRow(identity, body),
  }
);
