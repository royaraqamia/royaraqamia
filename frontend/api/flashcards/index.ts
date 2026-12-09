import type { FlashcardsSyncSnapshot } from '@/shared/contracts/flashcards';
import { request } from '@/frontend/transport/http';

/**
 * The flashcards sync read. Its caller is `pull.ts`, which owns the merge and
 * the cursor; this function only knows the endpoint and the query string.
 */
export async function getFlashcardsSyncSnapshot(
  since?: string | null
): Promise<FlashcardsSyncSnapshot> {
  const params = new URLSearchParams();
  if (since) params.set('since', since);
  const qs = params.toString();
  return request<FlashcardsSyncSnapshot>(`/cards/api/sync${qs ? `?${qs}` : ''}`);
}
