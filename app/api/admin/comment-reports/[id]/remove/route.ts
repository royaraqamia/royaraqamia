import { removeCommentReport } from '@/backend/controllers/comment-reports-admin';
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

/** The one staff action on a report (ADR-0217 decision 4): remove the comment. */
export const POST = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => removeCommentReport(identity, params.id),
  }
);
