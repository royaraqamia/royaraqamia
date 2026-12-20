import { adminListBookings } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = request.nextUrl;
      const page = Number(searchParams.get('page') ?? '1') || 1;
      const pageSize = Number(searchParams.get('pageSize') ?? '50') || 50;
      return adminListBookings(identity, page, pageSize, searchParams.get('status'));
    },
  }
);
