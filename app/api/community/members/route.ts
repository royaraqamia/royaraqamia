import { listMemberPage } from '@/backend/controllers/community';
import { defineRoute } from '@/backend/transport/route';

/** The roster's next keyset page, fetched when the reader asks for more. */
export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) =>
      listMemberPage(request.nextUrl.searchParams.get('cursor') || null),
  }
);
