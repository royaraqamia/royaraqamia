'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import type { Flashcard, FlashcardDeck } from '@/shared/contracts/flashcards';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ReviewSession } from './review-session';

/**
 * One sitting over a deck, as a page of its own (`/cards/[id]/review`).
 *
 * The queue is read once, when the page opens: grading a card writes a review
 * and bumps the store's revision, and a session that re-read on every write
 * would rebuild its queue under the reader. Leaving is the floating back
 * control's job, the same one every secondary page has.
 */
export function ReviewPageClient({ deckId }: { deckId: string }) {
  const router = useRouter();
  const { store } = useFlashcards();

  const [deck, setDeck] = useState<FlashcardDeck | null | undefined>(undefined);
  const [missing, setMissing] = useState(false);
  const [cards, setCards] = useState<Flashcard[] | null>(null);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void store
      .getDeck(deckId)
      .then((row) => {
        if (cancelled) return;
        const live = row && !row.deletedAt ? row : null;
        setDeck(live);
        setMissing(live === null);
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store, deckId]);

  useEffect(() => {
    if (missing) router.replace('/cards');
  }, [missing, router]);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void store
      .getCards(deckId)
      .then((rows) => {
        if (!cancelled) setCards(rows);
      })
      .catch(() => {
        if (!cancelled) setCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, deckId]);

  if (!deck || cards === null || !store) {
    return (
      <div
        className="mx-auto h-96 w-full max-w-3xl animate-pulse rounded-3xl border border-border/40 bg-muted/30"
        aria-busy="true"
        aria-label="جاري تحضير المراجعة"
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-8 sm:px-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <SectionTitle as="h1" size="card" dataVisual="flashcards-review-title">
          <SectionTitleHighlight>{deck.title}</SectionTitleHighlight>
        </SectionTitle>
      </div>

      <ReviewSession
        cards={cards}
        store={store}
        onExit={() => router.replace(`/cards/${deckId}`)}
      />
    </div>
  );
}
