import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/frontend/api/flashcards', () => ({ getFlashcardsSyncSnapshot: vi.fn() }));

import { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { pullFlashcardsData } from '@/frontend/api/flashcards/pull';
import { getFlashcardsSyncSnapshot } from '@/frontend/api/flashcards';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { SYNC_PAGE_SIZE, SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';
import type { Flashcard, FlashcardsSyncSnapshot } from '@/shared/contracts/flashcards';

const IDENTITY = userIdentity('u-1');
const DECK_ID = '11111111-1111-7111-8111-111111111111';

function card(index: number): Flashcard {
  const id = `22222222-2222-7222-8222-${String(index).padStart(12, '0')}`;
  return {
    id,
    clientId: id,
    deckId: DECK_ID,
    kind: 'basic',
    front: `سؤال ${index}`,
    back: `جواب ${index}`,
    state: 'new',
    dueAt: null,
    stability: null,
    difficulty: null,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
  };
}

/** The 20 pages a cold device sees for a 10,000-card deck, in order. */
function pages(total: number): FlashcardsSyncSnapshot[] {
  const count = Math.ceil(total / SYNC_PAGE_SIZE);
  return Array.from({ length: count }, (_, page) => ({
    decks: [],
    cards: Array.from(
      { length: Math.min(SYNC_PAGE_SIZE, total - page * SYNC_PAGE_SIZE) },
      (_, index) => card(page * SYNC_PAGE_SIZE + index)
    ),
    cursor: `v1.page-${page + 1}`,
    hasMore: page < count - 1,
  }));
}

describe('pullFlashcardsData paging (#2359)', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.mocked(getFlashcardsSyncSnapshot).mockReset();
  });

  it('converges on a 10,000-card deck over consecutive bounded pages', async () => {
    const deckPages = pages(10_000);
    vi.mocked(getFlashcardsSyncSnapshot).mockImplementation(
      async () => deckPages.shift() as FlashcardsSyncSnapshot
    );

    const store = await FlashcardsLocalStore.open(IDENTITY);
    try {
      expect(await pullFlashcardsData(store)).toBe(10_000);
      expect(getFlashcardsSyncSnapshot).toHaveBeenCalledTimes(20);
      // Each request resumes from the cursor the previous page carried, not
      // from the start: page two onward never re-downloads page one.
      expect(getFlashcardsSyncSnapshot).toHaveBeenNthCalledWith(2, 'v1.page-1');
      expect(getFlashcardsSyncSnapshot).toHaveBeenNthCalledWith(20, 'v1.page-19');

      expect(await store.getCards(DECK_ID)).toHaveLength(10_000);
      expect(await store.getSyncCursor()).toBe('v1.page-20');
    } finally {
      store.close();
    }
  });

  it('starts from the cursor the store already holds', async () => {
    vi.mocked(getFlashcardsSyncSnapshot).mockResolvedValue({
      decks: [],
      cards: [card(0)],
      cursor: 'v1.resumed',
      hasMore: false,
    });

    const store = await FlashcardsLocalStore.open(IDENTITY);
    try {
      await store.setSyncCursor('v1.held');
      await pullFlashcardsData(store);
      expect(getFlashcardsSyncSnapshot).toHaveBeenCalledWith('v1.held');
    } finally {
      store.close();
    }
  });

  it('does not loop on a page that claims more but carries no cursor', async () => {
    vi.mocked(getFlashcardsSyncSnapshot).mockResolvedValue({
      decks: [],
      cards: [],
      cursor: null,
      hasMore: true,
    });

    const store = await FlashcardsLocalStore.open(IDENTITY);
    try {
      expect(await pullFlashcardsData(store)).toBe(0);
      expect(getFlashcardsSyncSnapshot).toHaveBeenCalledTimes(1);
    } finally {
      store.close();
    }
  });

  it('stops after the page budget and leaves the cursor for the next event', async () => {
    let page = 0;
    vi.mocked(getFlashcardsSyncSnapshot).mockImplementation(async () => {
      page += 1;
      return { decks: [], cards: [], cursor: `v1.page-${page}`, hasMore: true };
    });

    const store = await FlashcardsLocalStore.open(IDENTITY);
    try {
      await pullFlashcardsData(store);
      expect(getFlashcardsSyncSnapshot).toHaveBeenCalledTimes(SYNC_PULL_MAX_PAGES);
      expect(await store.getSyncCursor()).toBe(`v1.page-${SYNC_PULL_MAX_PAGES}`);
    } finally {
      store.close();
    }
  });
});
