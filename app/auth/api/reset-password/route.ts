import { authIpRateLimitPolicy, resetPassword } from '@/backend/controllers/auth';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => authIpRateLimitPolicy('reset', ip) },
    whenLimited: (message) => jsonResult(400, { error: message }),
    handler: async ({ body }) =>
      resetPassword(
        body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}
      ),
  }
);
