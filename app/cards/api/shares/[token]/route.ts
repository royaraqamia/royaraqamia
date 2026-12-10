import { revokeDeckShare } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';

/** Revoking a link: the token stops answering, and its snapshot is wiped. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return toNextResponse(await revokeDeckShare(token));
}
