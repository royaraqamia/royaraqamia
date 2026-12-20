import {
  consultationBookingRateLimitPolicy,
  createBooking,
} from '@/backend/controllers/consultation';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => consultationBookingRateLimitPolicy(ip) },
    whenLimited: (message) => jsonResult(429, { success: false, error: message }),
    handler: async ({ body, ip }) => createBooking(body ?? null, ip),
  }
);
