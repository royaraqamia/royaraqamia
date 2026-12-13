import { listAdminUsers } from '@/backend/controllers/admin-users';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = new URL(request.url);
      return listAdminUsers(identity, {
        search: searchParams.get('search') ?? undefined,
        limit: searchParams.get('limit') ?? undefined,
      });
    },
  }
);
