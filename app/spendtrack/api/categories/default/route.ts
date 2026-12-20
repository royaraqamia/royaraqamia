import { getDefaultCategories } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

/**
 * The shared default categories, for seeding a guest's Local Store (#449).
 * Never-cache by prefix (`/spendtrack/api`), so the SWR cache never holds it.
 */
export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => getDefaultCategories() }
);
