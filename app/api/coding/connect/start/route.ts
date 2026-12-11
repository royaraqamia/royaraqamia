import { NextRequest } from 'next/server';

import { startCodingConnectHandler } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { toNextResponse } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req.headers)) {
    return toNextResponse(forbidden());
  }
  return toNextResponse(await startCodingConnectHandler(req.headers));
}
