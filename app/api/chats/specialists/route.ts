import { listTeamSpecialists } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * The team hub's roster (#2012). Public catalogue fields plus the member's own
 * required-app state, so the read is `no-store` (ADR-0234 decision 9).
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listTeamSpecialists(identity),
  }
);
