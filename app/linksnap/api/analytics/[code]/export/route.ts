import { exportUrlAnalytics } from '@/backend/controllers/linksnap';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type CodeParams = { code: string };

function defineCodeRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, CodeParams, RouteOutcome, 'either'>
) {
  return defineRoute<F, CodeParams, RouteOutcome, 'either'>(facts, options);
}

export const GET = defineCodeRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request, params }) =>
      exportUrlAnalytics(
        request.headers.get('Authorization'),
        params.code,
        new URL(request.url).searchParams
      ),
  }
);
