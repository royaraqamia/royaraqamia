import { NextRequest } from 'next/server';

import { deleteCodingWorkspace } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { toNextResponse } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(req.headers)) {
    return toNextResponse(forbidden());
  }
  const { id } = await params;
  return toNextResponse(await deleteCodingWorkspace(req.headers, id));
}
