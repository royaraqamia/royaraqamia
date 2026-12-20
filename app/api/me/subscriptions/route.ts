import {
  listMySubscriptionRequests,
  submitSubscriptionRequest,
} from '@/backend/controllers/subscriptions';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listMySubscriptionRequests(identity) }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => submitSubscriptionRequest(identity, body ?? {}),
  }
);
