import { listChatReports } from '@/backend/controllers/chat-reports-admin';
import { defineRoute } from '@/backend/transport/route';

/**
 * The chat-report review queue (ADR-0113). The admin door is the descriptor's;
 * the reader stays narrow — listing, the frozen snapshot, `reviewed`/`dismissed`.
 */
export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) =>
      listChatReports(identity, {
        status: new URL(request.url).searchParams.get('status'),
      }),
  }
);
