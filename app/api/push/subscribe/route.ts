import {
  pushSubscribeRateLimitPolicy,
  subscribePush,
  unsubscribePush,
} from '@/backend/controllers/push';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: { subject: (identity) => pushSubscribeRateLimitPolicy(identity.userId) },
    handler: async ({ identity, body, request }) =>
      subscribePush(identity, body ?? {}, request.headers),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      unsubscribePush(identity, body ?? {}, request.headers),
  }
);
