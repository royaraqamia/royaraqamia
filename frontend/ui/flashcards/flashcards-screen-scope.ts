import type { ScreenScope } from '@/frontend/state/screen-scopes';

/**
 * What the flashcards screens register while they draw (ADR-0181).
 *
 * Decks and cards are local-first and their titles, descriptions, fronts and
 * backs stay on the device: the scopes publish deck and card ids only, in
 * `focus`, and the open dialog in `overlays`. The page-level rows are what make
 * a turn know it is on a deck or in a review sitting instead of guessing from
 * the path alone; none of them hands over card text or an unsent draft.
 */
export function flashcardsScreenScope(): ScreenScope {
  return { id: 'flashcards.page', kind: 'screen' };
}

/** The deck composer on the deck list (a new deck, not an edit). */
export function flashcardsNewDeckScope(open: boolean): ScreenScope | null {
  return open ? { id: 'flashcards.deck-new', kind: 'dialog' } : null;
}

/** The deck page, naming the deck in hand when the path carries its id. */
export function flashcardsDeckPageScope(deckId: string): ScreenScope {
  return {
    id: 'flashcards-deck.page',
    kind: 'screen',
    focus: deckId ? { kind: 'deck', id: deckId } : null,
  };
}

/** The deck editor opened over the deck page. */
export function flashcardsDeckEditScope(open: boolean, deckId?: string | null): ScreenScope | null {
  if (!open) return null;
  return {
    id: 'flashcards-deck.deck-edit',
    kind: 'dialog',
    focus: deckId ? { kind: 'deck', id: deckId } : null,
  };
}

/** The card editor opened over the deck page, naming the card being edited. */
export function flashcardsCardEditScope(open: boolean, cardId?: string | null): ScreenScope | null {
  if (!open) return null;
  return {
    id: 'flashcards-deck.card-edit',
    kind: 'dialog',
    focus: cardId ? { kind: 'card', id: cardId } : null,
  };
}

/** The share dialog opened over the deck page. */
export function flashcardsShareScope(open: boolean, deckId?: string | null): ScreenScope | null {
  if (!open) return null;
  return {
    id: 'flashcards-deck.share',
    kind: 'dialog',
    focus: deckId ? { kind: 'deck', id: deckId } : null,
  };
}

/** The review sitting, naming the card currently in hand. */
export function flashcardsReviewScope(cardId: string | null): ScreenScope {
  return {
    id: 'flashcards-review.card',
    kind: 'screen',
    focus: cardId ? { kind: 'card', id: cardId } : null,
  };
}

/** A shared deck opened by its public link; the token stays in the route. */
export function flashcardsSharedScope(): ScreenScope {
  return { id: 'flashcards-shared.page', kind: 'screen' };
}
