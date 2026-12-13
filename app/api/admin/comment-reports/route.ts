import { listCommentReports } from '@/backend/controllers/comment-reports-admin';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      listCommentReports(identity, {
        status: new URL(request.url).searchParams.get('status'),
      }),
  }
);
