import { loadPlanCatalog } from '@/backend/loaders/plans';
import { publicEdgeCache } from '@/backend/transport/cache-policy';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

/**
 * The public plan catalogue, for the bundled app's `/pricing` and
 * `/pricing/subscribe` documents (#2507).
 *
 * It returns the same catalogue object the two server pages render
 * (`loadPlanCatalog`), so the app target cannot promise a price or a ceiling
 * the site does not. The catalogue changes through migrations, not traffic, so
 * the answer carries the same five-minute edge budget as the page's ISR.
 */
export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => {
      const catalog = await loadPlanCatalog();
      return jsonResult(200, { success: true, catalog }, { headers: publicEdgeCache(300) });
    },
  }
);
