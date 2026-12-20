import { listSubscriptionRequests } from '@/backend/controllers/subscriptions';
import { defineRoute } from '@/backend/transport/route';

/** The Admin list. The reader's own submit and history are `/api/me/subscriptions`. */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = request.nextUrl;
      return listSubscriptionRequests(
        identity,
        Number(searchParams.get('page') ?? '1') || 1,
        Number(searchParams.get('pageSize') ?? '20') || 20,
        searchParams.get('status'),
        searchParams.get('search')
      );
    },
  }
);
