import type { FlashcardImportReport, FlashcardsSyncSnapshot } from '@/shared/contracts/flashcards';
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

/**
 * One `.apkg` upload (ADR-0259).
 *
 * The deck's id is minted here, before the file leaves the device: a retried
 * upload carries the same id, so the server finds the deck its first attempt
 * wrote instead of importing the package a second time.
 */
export async function importFlashcards(file: File, deckId: string): Promise<FlashcardImportReport> {
  const body = new FormData();
  body.set('deckId', deckId);
  body.set('file', file);

  const answer = await request<{ report: FlashcardImportReport }>('/cards/api/import', {
    method: 'POST',
    body,
  });
  return answer.report;
}
