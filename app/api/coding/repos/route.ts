import { listCodingRepos } from '@/backend/controllers/coding';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Repositories the member's GitHub App installation can reach, for the picker. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => listCodingRepos(identity),
  }
);
