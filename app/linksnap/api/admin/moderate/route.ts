import { moderateLink } from '@/backend/controllers/linksnap';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request, body }) =>
      moderateLink(
        request.headers.get('Authorization'),
        (body ?? {}) as { code?: unknown; isBlocked?: unknown }
      ),
  }
);
