import { readAgentMemory } from '@/backend/controllers/account-memory';
import { defineRoute } from '@/backend/transport/route';

/**
 * `GET /api/account/memory`: one keyset page of facts and the three per-scope
 * switches (ADR-0182 decision 6, #1428; #1936). `before` is opaque to the
 * client — the page sends back the cursor it was given.
 */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const params = request.nextUrl.searchParams;
      const before = params.get('before');
      const rawLimit = params.get('limit');
      return readAgentMemory(identity, before, rawLimit === null ? undefined : Number(rawLimit));
    },
  }
);
