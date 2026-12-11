import type {
  CopiedDeck,
  DeckShare,
  FlashcardImportReport,
  FlashcardsSyncSnapshot,
} from '@/shared/contracts/flashcards';
import { request } from '@/frontend/transport/http';

/**
 * One page of the flashcards pull. Its caller is `pull.ts`, which owns the
 * merge, the cursor and the loop over pages; this function only knows the
 * endpoint and the query string.
 */
export async function getFlashcardsSyncSnapshot(
  cursor?: string | null
): Promise<FlashcardsSyncSnapshot> {
  const params = new URLSearchParams();
  if (cursor) params.set('since', cursor);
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

/**
 * The owner's link for one deck (ADR-0259, phase 6). A share is a server-side
 * snapshot, so these calls need a session; a guest is asked to sign in first.
 */
export async function fetchDeckShare(deckId: string): Promise<DeckShare | null> {
  const answer = await request<{ share: DeckShare | null }>(
    `/cards/api/shares?deckId=${encodeURIComponent(deckId)}`
  );
  return answer.share;
}

export async function shareDeck(deckId: string): Promise<DeckShare> {
  const answer = await request<{ share: DeckShare }>('/cards/api/shares', {
    method: 'POST',
    body: JSON.stringify({ deckId }),
  });
  return answer.share;
}

export async function unshareDeck(token: string): Promise<void> {
  await request(`/cards/api/shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
}

/** Copies a link into the caller's account; the server does it in one transaction. */
export async function copySharedDeck(token: string): Promise<CopiedDeck> {
  const answer = await request<{ deck: CopiedDeck }>(
    `/cards/api/shares/${encodeURIComponent(token)}/copy`,
    { method: 'POST' }
  );
  return answer.deck;
}
