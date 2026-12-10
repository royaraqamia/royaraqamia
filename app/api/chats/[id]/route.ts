import { NextRequest } from 'next/server';

import { getChatThread } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `quota=0` is the site's header read (#2325): the composer's meters are a
  // separate route, so an open that never stages a file does not pay for them.
  // The field stays in the default answer for the app and for a build already
  // open in a browser.
  return toNextResponse(await getChatThread(id, req.nextUrl.searchParams.get('quota') !== '0'));
}
