import { listCodingLocalGrants } from '@/backend/controllers/coding';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The member's paired devices, newest first. No token or path is in the DTO. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listCodingLocalGrants(identity),
  }
);
