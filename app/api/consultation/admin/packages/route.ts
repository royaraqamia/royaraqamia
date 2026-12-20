import { adminCreatePackage, adminListPackages } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => adminListPackages(identity),
  }
);

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => adminCreatePackage(identity, body ?? null),
  }
);
