import { getFlashcardsSyncSnapshot } from '@/frontend/api/flashcards';
import type { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';

/**
 * The server half of Flashcards' reconciliation, as a plain function: the
 * surface and the background refresh both pull through it, and the cursor lives
 * in the store.
 *
 * The pull is a walk over bounded pages (#2359): each response carries the
 * position it stopped at, the store persists it, and the next request resumes
 * there. A 10,000-card deck is 20 small responses on a cold device instead of
 * one body the size of the plan cap, and an interrupted pull resumes where it
 * stopped rather than starting the deck over.
 */
export async function pullFlashcardsData(store: FlashcardsLocalStore): Promise<number> {
  let pulled = 0;
  let cursor = await store.getSyncCursor();

  for (let page = 0; page < SYNC_PULL_MAX_PAGES; page += 1) {
    const snapshot = await getFlashcardsSyncSnapshot(cursor);
    await store.applySyncSnapshot(snapshot);
    pulled += snapshot.decks.length + snapshot.cards.length;

    // A page with no cursor is the empty store; `hasMore` without a cursor
    // would be a server bug, and looping on it would spin forever.
    if (!snapshot.hasMore || !snapshot.cursor) break;
    cursor = snapshot.cursor;
  }

  return pulled;
}
