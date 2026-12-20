import { grantAgentTool, readAgentToolGrants } from '@/backend/controllers/agent-tool-grants';
import { defineRoute } from '@/backend/transport/route';

/**
 * `GET /api/account/assistant/grants`: the member's live tool grants and the
 * tools they may grant now (ADR-0180, #1438).
 *
 * `POST` grants one tier-1 tool the member has already seen run. A tier-2 or
 * tier-3 tool is refused here by the service, not only by the UI.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => readAgentToolGrants(identity) }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      grantAgentTool(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
