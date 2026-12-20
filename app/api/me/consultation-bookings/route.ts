import { listMyConsultationBookings } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listMyConsultationBookings(identity),
  }
);
