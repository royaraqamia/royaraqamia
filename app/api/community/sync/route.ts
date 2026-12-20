import { syncBlogpress } from '@/backend/controllers/blogpress';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => syncBlogpress(identity, request.nextUrl.searchParams),
  }
);
