import { getMcpCatalogRemoteOptions } from '@/backend/controllers/mcp-catalog';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * The addresses in the registry's own document, for the Admin Console's remote
 * picker (issue #1671). A separate request, made only when the picker opens.
 */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      getMcpCatalogRemoteOptions(identity, {
        registryName: request.nextUrl.searchParams.get('registryName'),
      }),
  }
);
