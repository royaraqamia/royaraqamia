import { readAgentActionAudit } from '@/backend/controllers/agent-action-audit';
import { defineRoute } from '@/backend/transport/route';

/**
 * `GET /api/account/assistant/audit`: one keyset page of the member's own
 * actions (ADR-0180 consequences, #1439). `product`, `outcome`, `limit` and the
 * opaque `before` cursor all come from the page that reads this route; the app
 * reads the same contract.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const params = request.nextUrl.searchParams;
      const rawLimit = params.get('limit');
      return readAgentActionAudit(
        identity,
        params.get('product'),
        params.get('outcome'),
        params.get('before'),
        rawLimit === null ? undefined : Number(rawLimit)
      );
    },
  }
);
