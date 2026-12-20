import { cookies } from 'next/headers';

import { login, authIpRateLimitPolicy } from '@/backend/controllers/auth';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * A login answers with JSON, and a session is a cookie on that same response.
 *
 * The Supabase server client writes its auth cookies into the request's cookie
 * store (`backend/config/supabase.ts`). A response built by `NextResponse.json`
 * does not necessarily carry those mutations, which left a 200 with no session
 * behind the visual gate's failed captures (#1574). Copy every value the login
 * changed onto the response explicitly, so a successful answer always carries
 * the cookie the next request needs.
 */
export const POST = defineStreamRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => authIpRateLimitPolicy('login', ip) },
    whenLimited: (message) => jsonResult(400, { error: message }),
    handler: async ({ request, body }) => {
      const payload =
        body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};

      const before = new Map((await cookies()).getAll().map(({ name, value }) => [name, value]));
      const result = await login(payload);
      const response = toNextResponse(result);

      for (const cookie of (await cookies()).getAll()) {
        if (before.get(cookie.name) === cookie.value) continue;
        // The cookie store exposes names and values only - the options Supabase
        // passed to setAll are not readable back. The session middleware refreshes
        // these cookies with its own options on the next document request, so the
        // defaults here only have to carry the answer across this first response.
        response.cookies.set(cookie.name, cookie.value, {
          path: '/',
          sameSite: 'lax',
          secure: request.nextUrl.protocol === 'https:',
        });
      }

      return response;
    },
  }
);
