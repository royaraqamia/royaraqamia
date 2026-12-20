import { saveAgentMemorySettings } from '@/backend/controllers/account-memory';
import { defineRoute } from '@/backend/transport/route';

/** `PATCH /api/account/memory/settings`: the per-scope switches (#1428). */
export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      saveAgentMemorySettings(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
