import { NextRequest } from 'next/server';

import { readAgentMemory } from '@/backend/controllers/account-memory';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `GET /api/account/memory`: one keyset page of facts and the three per-scope
 * switches (ADR-0182 decision 6, #1428; #1936). `before` is opaque to the
 * client — the page sends back the cursor it was given.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const before = params.get('before');
  const rawLimit = params.get('limit');
  return toNextResponse(
    await readAgentMemory(before, rawLimit === null ? undefined : Number(rawLimit))
  );
}
