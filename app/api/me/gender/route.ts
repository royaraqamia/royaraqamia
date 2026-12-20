import { updateGender } from '@/backend/controllers/profile';
import { defineRoute } from '@/backend/transport/route';

export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      updateGender(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
