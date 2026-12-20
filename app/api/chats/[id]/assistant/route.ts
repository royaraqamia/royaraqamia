import { startChatAgentTurn } from '@/backend/controllers/chat';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

/**
 * Start an assistant turn (ADR-0233).
 *
 * The POST reserves the allowance, writes the question and opens a queued row.
 * It answers JSON with the turn id, never an event stream: the runner owns the
 * answer, and the reader subscribes separately so a closed tab cannot cancel it.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, params, body, request }) =>
      startChatAgentTurn(
        identity,
        params.id,
        (body ?? {}) as Record<string, unknown>,
        request.headers
      ),
  }
);
