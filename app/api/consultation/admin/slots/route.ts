import { adminCreateSlot, adminListSlots } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      adminListSlots(identity, request.nextUrl.searchParams.get('from')),
  }
);

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => adminCreateSlot(identity, body ?? null),
  }
);
