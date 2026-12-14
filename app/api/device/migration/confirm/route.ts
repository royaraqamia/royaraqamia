import { deviceMigrationReadRateLimitPolicy } from '@/backend/config/rate-limiter';
import { confirmDeviceMigration } from '@/backend/controllers/device-migration';
import { defineRoute } from '@/backend/transport/route';

/**
 * The old origin asks whether the bundle pulled, and records that its copy is
 * gone (#2514, ADR-0283).
 *
 * The bundle calls this before navigating to the cleanup page, and the page
 * deletes only when the answer is `consumed: true` — the mark the pull itself
 * wrote. The bundle presents its Bearer token for a member's copy; the old
 * origin's page presents its session cookie. The confirmation is then recorded,
 * which is what lets the sweep drop the row; a retry after a reload answers the
 * same way instead of erroring.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'outcome' },
  {
    limiters: { ip: (ip) => deviceMigrationReadRateLimitPolicy(ip) },
    bodyMaxBytes: 1024,
    handler: async ({ request, body, report }) => {
      const result = await confirmDeviceMigration(body, request.headers.get('authorization'));
      report({ kind: result.status === 200 ? 'confirmed' : 'refused' });
      return result;
    },
  }
);
