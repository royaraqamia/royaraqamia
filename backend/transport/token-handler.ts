import type { NextRequest } from 'next/server';

import {
  handleAuthenticated,
  type BearerIdentity,
  type HandlerPolicy,
} from '@/backend/transport/authenticated-handler';
import type { HttpResult } from '@/backend/transport/http-result';

/**
 * Handler adapter for a credential the transport does not own (ADR-0276's
 * sibling for the routes the seam cannot name): a cron secret, an MCP runner
 * token, the IME's rewrite credential. The route supplies the verifier; this
 * adapter supplies the order — verify before the handler runs, answer `401`
 * when the verifier returns nobody, and map a thrown verifier to the seam's
 * failure body — so a token route cannot be written without one.
 */
export function withTokenCredential(
  authenticate: (request: NextRequest) => Promise<BearerIdentity | null>,
  request: NextRequest,
  run: (identity: BearerIdentity) => Promise<HttpResult>,
  policy: HandlerPolicy = {}
): Promise<HttpResult> {
  return handleAuthenticated(() => authenticate(request), run, policy);
}
