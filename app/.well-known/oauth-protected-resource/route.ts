import { buildProtectedResourceMetadata } from '@/backend/services/mcp/oauth-metadata';
import { corsHeaders, noStore } from '@/backend/services/mcp/oauth-http';
import { defineStreamRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * The resource and its authorization server are the configured origin, never
 * `new URL(req.url).origin` (ADR-0178) — see the authorization-server document
 * beside this one for what the request-derived version advertised in
 * production.
 */
export const GET = defineStreamRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () =>
      Response.json(buildProtectedResourceMetadata(), {
        headers: { ...corsHeaders(), ...noStore() },
      }),
  }
);

export const OPTIONS = defineStreamRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => new Response(null, { status: 204, headers: corsHeaders() }),
  }
);
