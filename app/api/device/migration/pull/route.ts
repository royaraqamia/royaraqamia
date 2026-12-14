import { deviceMigrationReadRateLimitPolicy } from '@/backend/config/rate-limiter';
import { pullDeviceMigration } from '@/backend/controllers/device-migration';
import { defineRoute } from '@/backend/transport/route';

/**
 * Hands the bundle one identity's copy (#2514, ADR-0283).
 *
 * Public because the bundle at `https://localhost` has no cookie for this
 * origin: a guest row is read by its 128-bit id, and a `user:` row still needs
 * the credential that owns it — the page's cookie or the bundle's Bearer token,
 * which the controller resolves. The id is in the body, never the URL, so it
 * does not land in an access log or a cache key.
 *
 * `no-store` is the seam's answer for a body, and here it is also the contract:
 * a copy is handed out, never cached at the edge.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'outcome' },
  {
    limiters: { ip: (ip) => deviceMigrationReadRateLimitPolicy(ip) },
    bodyMaxBytes: 1024,
    handler: async ({ request, body, report }) => {
      const result = await pullDeviceMigration(body, request.headers.get('authorization'));
      report({ kind: result.status === 200 ? 'pulled' : 'refused' });
      return result;
    },
  }
);
