import {
  approveNewsSourceRequest,
  rejectNewsSourceRequest,
} from '@/backend/controllers/news-admin';
import { jsonResult } from '@/backend/transport/http-result';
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
 * One decision per request, named by `action`, so the two outcomes cannot be
 * confused by a body that happens to carry both shapes.
 */
export const PATCH = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) => {
      const action = (body as { action?: unknown } | null)?.action;
      if (action === 'approve') {
        return approveNewsSourceRequest(identity, params.id, body);
      }
      if (action === 'reject') {
        return rejectNewsSourceRequest(identity, params.id, body);
      }
      return jsonResult(400, { success: false, error: 'إجراء غير معروف.' });
    },
  }
);
