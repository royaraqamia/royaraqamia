import { deviceMigrationRateLimitPolicy } from '@/backend/config/rate-limiter';
import { recordDeviceMigration } from '@/backend/controllers/device-migration';
import { defineRoute } from '@/backend/transport/route';
import { DEVICE_MIGRATION_MAX_BYTES } from '@/shared/contracts/device-migration-constants';

/**
 * The old origin receives the device's data once, before the bundle switches
 * origins (#2514, ADR-0283).
 *
 * Public because the page at `royaraqamia.com/migrate` is an anonymous document:
 * the session may be there (and then it proves the account identity) or it may
 * have expired, which must not lose the payload. The IP ceiling and the body
 * ceiling are the descriptor's: the rate limit runs before the body is read, and
 * the body is refused at five megabytes rather than parsed.
 *
 * `no-store` is the seam's answer for a body, and it is also the truth here: the
 * answer is an id and an expiry, never the payload back.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'outcome' },
  {
    limiters: { ip: (ip) => deviceMigrationRateLimitPolicy(ip) },
    bodyMaxBytes: DEVICE_MIGRATION_MAX_BYTES,
    handler: async ({ body, report }) => {
      const result = await recordDeviceMigration(body);
      report({ kind: result.status === 200 ? 'recorded' : 'refused' });
      return result;
    },
  }
);
