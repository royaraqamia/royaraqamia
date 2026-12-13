import { decideCommentReport } from '@/backend/controllers/comment-reports-admin';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type IdParams = { id: string };

/** The dynamic segment's type, without losing the facts literal's inference. */
function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) => decideCommentReport(identity, params.id, body),
  }
);
