import { listChatMessages, sendChatMessage } from '@/backend/controllers/chat';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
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

export const GET = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      // `before` steps back through the thread; `after` asks only for the lines
      // newer than the newest one the member holds (#2262), which is what a live
      // insert costs instead of the whole page.
      listChatMessages(
        identity,
        params.id,
        request.nextUrl.searchParams.get('before'),
        request.nextUrl.searchParams.get('after'),
        // `with=thread` rides the header on the page (#2264), so a cold open is
        // one request instead of two. Every other caller leaves it out.
        request.nextUrl.searchParams.get('with') === 'thread',
        // The site asks for that header without the composer's meters (#2325);
        // the quota route answers them on the screen that stages a file.
        request.nextUrl.searchParams.get('quota') !== '0'
      ),
  }
);

export const POST = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, params, body, request }) =>
      sendChatMessage(
        identity,
        params.id,
        (body ?? {}) as Record<string, unknown>,
        request.headers
      ),
  }
);
