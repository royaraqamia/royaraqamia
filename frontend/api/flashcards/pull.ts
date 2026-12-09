import type { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { getFlashcardsSyncSnapshot } from '@/frontend/api/flashcards';

/**
 * The server half of Flashcards' reconciliation, as a plain function: the
 * surface and the background refresh both pull through it, and the cursor lives
 * in the store.
 */
export async function pullFlashcardsData(store: FlashcardsLocalStore): Promise<number> {
  const since = await store.getSyncCursor();
  const snapshot = await getFlashcardsSyncSnapshot(since);
  await store.applySyncSnapshot(snapshot);
  return snapshot.decks.length + snapshot.cards.length;
}
