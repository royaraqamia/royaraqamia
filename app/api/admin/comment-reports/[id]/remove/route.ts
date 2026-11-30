import { toNextResponse } from '@/backend/transport/http-result';
import { removeCommentReport } from '@/backend/controllers/comment-reports-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return toNextResponse(await removeCommentReport(id));
}
