import { NextRequest } from 'next/server';
import { listMemberPage } from '@/backend/controllers/community';
import { toNextResponse } from '@/backend/transport/http-result';

/** The roster's next keyset page, fetched when the reader asks for more. */
export async function GET(req: NextRequest) {
  return toNextResponse(await listMemberPage(req.nextUrl.searchParams.get('cursor')));
}
