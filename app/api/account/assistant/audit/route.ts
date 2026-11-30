import { NextRequest } from 'next/server';

import { readAgentActionAudit } from '@/backend/controllers/agent-action-audit';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `GET /api/account/assistant/audit`: one keyset page of the member's own
 * actions (ADR-0180 consequences, #1439). `product`, `outcome`, `limit` and the
 * opaque `before` cursor all come from the page that reads this route; the app
 * reads the same contract.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const rawLimit = params.get('limit');
  return toNextResponse(
    await readAgentActionAudit(
      params.get('product'),
      params.get('outcome'),
      params.get('before'),
      rawLimit === null ? undefined : Number(rawLimit)
    )
  );
}
