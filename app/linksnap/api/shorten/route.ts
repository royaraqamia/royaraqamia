import { AsyncLocalStorage } from 'node:async_hooks';

import { shortenRateLimitPolicy } from '@/backend/config/rate-limiter';
import { shortenUrl } from '@/backend/controllers/linksnap';
import { stampVisitorCookie, visitorKeyFor } from '@/backend/middleware/visitor-cookie';
import { toNextResponse } from '@/backend/transport/http-result';
import {
  defineStreamRoute,
  type RouteFacts,
  type RouteHandler,
  type RouteOutcome,
  type StreamRouteOptions,
} from '@/backend/transport/route';
import { resolveOptionalMember } from '@/backend/transport/session-or-bearer-handler';

/**
 * The shorten ceiling keys on the optional member when a credential is
 * presented, and the descriptor's `limiters.ip` callback only receives the
 * address. Resolve the optional credential once, before the seam's stages, and
 * carry the subject to the ceiling and the handler for this request (#2470).
 */
const shortenMemberId = new AsyncLocalStorage<string | null>();

function defineShortenRoute<const F extends RouteFacts>(
  facts: F,
  options: StreamRouteOptions<F, Record<string, string>, RouteOutcome>
): RouteHandler<Record<string, string>> {
  const route = defineStreamRoute<F, Record<string, string>, RouteOutcome>(facts, options);
  return async (request, context) => {
    const member = await resolveOptionalMember(request.headers.get('Authorization'));
    return shortenMemberId.run(member?.id ?? null, () => route(request, context));
  };
}

export const POST = defineShortenRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: {
      ip: (ip) => shortenRateLimitPolicy(shortenMemberId.getStore() ?? null, ip),
    },
    handler: async ({ request, ip, body }) => {
      const authorization = request.headers.get('Authorization');
      const payload =
        body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};

      // The counted action mints the visitor id it counts against (ADR-0176): the
      // middleware stopped stamping it on documents because a response that sets a
      // cookie is never cached at the edge, and a `POST` is not cached at all.
      const visitor = visitorKeyFor(request);
      const response = toNextResponse(
        await shortenUrl(authorization, ip, payload, visitor.key, {
          userId: shortenMemberId.getStore() ?? null,
        })
      );

      return visitor.minted ? stampVisitorCookie(response, visitor.key) : response;
    },
  }
);
