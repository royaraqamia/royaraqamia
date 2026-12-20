import { exportAgentMemory } from '@/backend/controllers/account-memory';
import { defineRoute } from '@/backend/transport/route';

/**
 * `GET /api/account/memory/export`: the same rows the page draws, as a file the
 * member downloads (ADR-0182 decision 6, #1428).
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => exportAgentMemory(identity) }
);
