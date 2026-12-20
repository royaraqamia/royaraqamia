import { authIpRateLimitPolicy, resendOtp } from '@/backend/controllers/auth';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => authIpRateLimitPolicy('resend', ip) },
    whenLimited: (message) => jsonResult(400, { error: message }),
    handler: async ({ body }) =>
      resendOtp(body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}),
  }
);
