import {
  disconnectAllMcpConnectedApps,
  listMcpConnectedApps,
} from '@/backend/controllers/mcp-connected-apps';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listMcpConnectedApps(identity),
  }
);

/** Disconnect every MCP client the caller has connected. */
export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      disconnectAllMcpConnectedApps(identity, request.headers),
  }
);
