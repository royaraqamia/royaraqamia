import { NextRequest } from 'next/server';
import { toNextResponse } from '@/backend/transport/http-result';
import { getMyUsage } from '@/backend/controllers/plans';

export async function GET(req: NextRequest) {
  // `fresh` is the account card's reload: it bypasses the instance's
  // five-minute cache, while the shell's page-load read takes it.
  return toNextResponse(await getMyUsage(req.nextUrl.searchParams.has('fresh')));
}
