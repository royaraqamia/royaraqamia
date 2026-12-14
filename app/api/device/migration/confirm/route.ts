import { deviceMigrationReadRateLimitPolicy } from '@/backend/config/rate-limiter';
import { confirmDeviceMigration } from '@/backend/controllers/device-migration';
import { defineRoute } from '@/backend/transport/route';

/**
 * The old origin asks whether the bundle pulled, and records that its copy is
 * gone (#2514, ADR-0283).
 *
 * The page calls this before deleting anything, and deletes only when the
 * answer is `consumed: true` — the mark the pull itself wrote. The confirmation
 * is then recorded, which is what lets the sweep drop the row; a retry after a
 * reload answers the same way instead of erroring.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'outcome' },
  {
    limiters: { ip: (ip) => deviceMigrationReadRateLimitPolicy(ip) },
    bodyMaxBytes: 1024,
    handler: async ({ body, report }) => {
      const result = await confirmDeviceMigration(body);
      report({ kind: result.status === 200 ? 'confirmed' : 'refused' });
      return result;
    },
  }
);
