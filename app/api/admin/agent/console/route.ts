import { readAgentConsole, setAgentConsolePause } from '@/backend/controllers/agent-console-admin';
import { defineRoute } from '@/backend/transport/route';

/** The Admin Console's proof read and its deployment-wide run switch (#1450). */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      readAgentConsole(identity, { limit: request.nextUrl.searchParams.get('limit') }),
  }
);

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => setAgentConsolePause(identity, body),
  }
);
