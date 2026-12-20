import { codingConnectErrors, finishCodingConnect } from '@/backend/controllers/coding';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GitHub redirects the member's own browser here; the answer is always a 303.
 * 'Cache-Control': 'no-store' — the query carries a one-time state and code.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    errors: codingConnectErrors,
    handler: async ({ identity, request }) =>
      finishCodingConnect(identity, request.nextUrl.searchParams),
  }
);
