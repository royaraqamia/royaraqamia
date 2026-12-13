import { listPlanUsers } from '@/backend/controllers/plans-admin';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = new URL(request.url);
      return listPlanUsers(identity, {
        search: searchParams.get('search') ?? undefined,
        page: searchParams.get('page') ?? undefined,
        pageSize: searchParams.get('pageSize') ?? undefined,
      });
    },
  }
);
