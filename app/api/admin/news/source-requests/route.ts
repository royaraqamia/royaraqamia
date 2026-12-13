import { listNewsSourceRequests } from '@/backend/controllers/news-admin';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      listNewsSourceRequests(identity, {
        status: new URL(request.url).searchParams.get('status') ?? undefined,
      }),
  }
);
