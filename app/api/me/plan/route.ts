import { NextRequest } from 'next/server';
import { toNextResponse } from '@/backend/transport/http-result';
import { getMyPlan } from '@/backend/controllers/plans';

export async function GET(req: NextRequest) {
  // `fresh` is the plan page's explicit reload; mount and focus take the
  // instance's five-minute cache.
  return toNextResponse(await getMyPlan(req.nextUrl.searchParams.has('fresh')));
}
