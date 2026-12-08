import { NextRequest } from 'next/server';

import { sweepChatThreads } from '@/backend/controllers/chat-threads';
import { toNextResponse } from '@/backend/transport/http-result';

/** The daily call; `CRON_SECRET` is what authorises it. */
export async function GET(req: NextRequest) {
  return toNextResponse(await sweepChatThreads(req.headers));
}
