import { deleteNotification, markNotificationRead } from '@/backend/controllers/notifications';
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
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ params }) => markNotificationRead(params.id) }
);

export const DELETE = defineIdRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ params }) => deleteNotification(params.id) }
);
