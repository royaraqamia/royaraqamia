import { authenticateAdminSync, syncAdminAllowlist } from '@/backend/controllers/admin-allowlist';
import { defineRoute } from '@/backend/transport/route';

/**
 * The scheduled allowlist mirror. `ADMIN_SYNC_SECRET` is the token; the
 * descriptor's token door verifies it before the handler, so the controller is
 * only the sync.
 */
export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateAdminSync(request.headers.get('authorization')),
    handler: async ({ request }) =>
      syncAdminAllowlist({ dryRun: request.nextUrl.searchParams.get('dryRun') === '1' }),
  }
);
