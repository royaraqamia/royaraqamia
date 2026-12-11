import { NextRequest } from 'next/server';

import { cancelCodingTask, getCodingTask } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { toNextResponse } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return toNextResponse(await getCodingTask(req.headers, id));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(req.headers)) {
    return toNextResponse(forbidden());
  }
  const { id } = await params;
  return toNextResponse(await cancelCodingTask(req.headers, id));
}
