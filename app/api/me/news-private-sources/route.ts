import { getMyNewsPrivateSources } from '@/backend/controllers/news';
import { defineRoute } from '@/backend/transport/route';

/**
 * The reader's one list: the feeds they hold and the links still on their way
 * (ADR-0130), with the plan's ceiling.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity }) => getMyNewsPrivateSources(identity),
  }
);
