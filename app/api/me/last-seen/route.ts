import { touchLastSeen } from '@/backend/controllers/profile';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity, request }) => touchLastSeen(identity, request.headers) }
);
