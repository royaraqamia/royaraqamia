import { copySharedDeck } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * Adding a shared deck to the signed-in caller's account: one transaction on
 * the server, priced against the receiver's ceilings.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return toNextResponse(await copySharedDeck(token));
}
