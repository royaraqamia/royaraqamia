import { getChatThread } from '@/backend/controllers/chat';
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
      // `quota=0` is the site's header read (#2325): the composer's meters are a
      // separate route, so an open that never stages a file does not pay for them.
      // The field stays in the default answer for the app and for a build already
      // open in a browser.
      getChatThread(identity, params.id, request.nextUrl.searchParams.get('quota') !== '0'),
  }
);
