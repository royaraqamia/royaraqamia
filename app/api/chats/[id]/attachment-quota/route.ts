import { NextRequest } from 'next/server';

import { getChatAttachmentQuota } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return toNextResponse(await getChatAttachmentQuota(id));
}
