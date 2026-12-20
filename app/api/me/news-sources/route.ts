import { getMyNewsSources, updateMyNewsSources } from '@/backend/controllers/news';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => getMyNewsSources(identity),
  }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, request, body }) =>
      updateMyNewsSources(identity, request.headers, body ?? {}),
  }
);
