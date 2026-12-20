import { getMyPlan } from '@/backend/controllers/plans';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    // `fresh` is the plan page's explicit reload; mount and focus take the
    // instance's five-minute cache.
    handler: async ({ identity, request }) =>
      getMyPlan(identity, request.nextUrl.searchParams.has('fresh')),
  }
);
