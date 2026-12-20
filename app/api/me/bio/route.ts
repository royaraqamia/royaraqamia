import { updateBio } from '@/backend/controllers/profile';
import { defineRoute } from '@/backend/transport/route';

export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      updateBio(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
