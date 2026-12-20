import { authenticateCron, runChatAgentTurns } from '@/backend/controllers/chat';
import { defineRoute } from '@/backend/transport/route';

/**
 * The assistant's worker (ADR-0125), called by `wake_agent_turns()`'s pg_cron
 * doorbell with `CRON_SECRET`.
 *
 * Kept under `/api/internal` because nothing a member can click should reach it:
 * it finishes a turn that was abandoned, as the member, through a session minted
 * for that turn.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateCron(request.headers),
    handler: async () => runChatAgentTurns(),
  }
);
