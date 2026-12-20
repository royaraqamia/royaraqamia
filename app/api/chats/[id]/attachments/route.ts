import { getChatAttachments } from '@/backend/controllers/chat';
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

/**
 * A page's attachments, signed in one answer (#2302).
 *
 * The thread's pictures were signed one per mount, so a page with ten of them
 * opened ten requests before the first could paint. `ids` names the attachments
 * the page holds; the controller bounds how many, and the thread they belong to
 * is the route's own, so a batch cannot reach across conversations.
 */
export const GET = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) => {
      const ids = (request.nextUrl.searchParams.get('ids') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0);

      return getChatAttachments(identity, params.id, ids);
    },
  }
);
