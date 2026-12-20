import {
  consultationBookingEditRateLimitPolicy,
  updateMyConsultationBooking,
} from '@/backend/controllers/consultation';
import { jsonResult } from '@/backend/transport/http-result';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'subject', body: 'json', telemetry: 'none' },
  {
    limiters: {
      subject: (identity) => consultationBookingEditRateLimitPolicy(identity.userId),
    },
    whenLimited: (message) => jsonResult(429, { success: false, error: message }),
    handler: async ({ identity, params, body }) =>
      updateMyConsultationBooking(identity, params.id, body ?? null),
  }
);
