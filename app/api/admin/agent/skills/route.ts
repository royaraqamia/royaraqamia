import { listAgentSkillOutcomes } from '@/backend/controllers/agent-skill-telemetry-admin';
import { defineRoute } from '@/backend/transport/route';

/** The Admin Console's specialist tallies (#1449). Read-only. */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listAgentSkillOutcomes(identity) }
);
