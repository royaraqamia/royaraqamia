import { after } from 'next/server';

import { unlockRateLimitPolicy } from '@/backend/config/rate-limiter';
import { unlockLinkPassword } from '@/backend/controllers/linksnap';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => unlockRateLimitPolicy(ip) },
    handler: async ({ body }) => {
      const payload =
        body !== null && typeof body === 'object'
          ? (body as { code?: unknown; password?: unknown })
          : {};

      return unlockLinkPassword(
        payload,
        // The unlock is where a protected link's click actually lands, so its
        // click write and owner notification get the same `after()` treatment as
        // the redirect route; a bare promise can be cut when the response is sent.
        (promise) => after(() => promise)
      );
    },
  }
);
