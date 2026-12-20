import { cancelCodingTask, getCodingTask } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { forbidden } from '@/backend/transport/refusal';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
    handler: async ({ identity, params }) => getCodingTask(identity, params.id),
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request, params }) => {
      if (!isSameOrigin(request.headers)) {
        return forbidden();
      }
      return cancelCodingTask(identity, params.id);
    },
  }
);
