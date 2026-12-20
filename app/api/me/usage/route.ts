import { getMyUsage } from '@/backend/controllers/plans';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    // `fresh` is the account card's reload: it bypasses the instance's
    // five-minute cache, while the shell's page-load read takes it.
    handler: async ({ identity, request }) =>
      getMyUsage(identity, request.nextUrl.searchParams.has('fresh')),
  }
);
