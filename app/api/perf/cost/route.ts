import { NextRequest } from 'next/server';

import { getQueryCostReport } from '@/backend/controllers/perf-cost';
import { toNextResponse } from '@/backend/transport/http-result';

/** The dashboard's read of the bounded query-cost and origin series. */
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  return toNextResponse(await getQueryCostReport(req.headers, new URL(req.url).searchParams));
}
