import { deleteExpense, updateExpense } from '@/backend/controllers/spendtrack';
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

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) =>
      updateExpense(params.id, (body ?? {}) as Record<string, unknown>),
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) =>
      deleteExpense(params.id, (body ?? {}) as Record<string, unknown>),
  }
);
