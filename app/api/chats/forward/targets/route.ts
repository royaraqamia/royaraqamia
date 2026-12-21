import { searchForwardMembers } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/** The forward picker's verified-member search, with existing direct chat ids. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      searchForwardMembers(identity, request.nextUrl.searchParams.get('q')),
  }
);
