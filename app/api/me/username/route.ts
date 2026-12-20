import { usernameAvailabilityRateLimitPolicy } from '@/backend/config/rate-limiter';
import { checkUsernameAvailability, updateUsername } from '@/backend/controllers/profile';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'subject', body: 'none', telemetry: 'none' },
  {
    limiters: { subject: (identity) => usernameAvailabilityRateLimitPolicy(identity.userId) },
    handler: async ({ identity, request }) =>
      checkUsernameAvailability(identity, request.nextUrl.searchParams.get('username')),
  }
);

export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) =>
      updateUsername(identity, (body ?? {}) as Record<string, unknown>),
  }
);
