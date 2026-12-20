import { slugAvailabilityRateLimitPolicy } from '@/backend/config/rate-limiter';
import { checkCodeAvailability } from '@/backend/controllers/linksnap';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    door: 'either',
    limiters: { ip: (ip) => slugAvailabilityRateLimitPolicy(ip) },
    handler: async ({ identity, request }) =>
      checkCodeAvailability(identity, new URL(request.url).searchParams.get('code')),
  }
);
