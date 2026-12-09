'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import type { Flashcard, FlashcardDeck, FlashcardGrade } from '@/shared/contracts/flashcards';
import type { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { Button } from '@/frontend/ui/primitives/button';
import { cn } from '@/frontend/shared/cn';
import { clozeAnswer, clozePrompt } from './cloze';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface ReviewSessionProps {
  deck: FlashcardDeck;
  cards: Flashcard[];
  store: FlashcardsLocalStore;
  onExit: () => void;
}

interface GradeOption {
  rating: FlashcardGrade;
  label: string;
  className: string;
}

const GRADES: readonly GradeOption[] = [
  { rating: 1, label: C.again, className: 'bg-rose-500/10 text-rose-700 ring-rose-500/30' },
  { rating: 2, label: C.hard, className: 'bg-amber-500/10 text-amber-700 ring-amber-500/30' },
  { rating: 3, label: C.good, className: 'bg-primary/10 text-primary ring-primary/30' },
  { rating: 4, label: C.easy, className: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/30' },
];

/** Due first, then never-graded, in the order they were written. */
function buildQueue(cards: Flashcard[], now: Date): Flashcard[] {
  const time = now.getTime();
  const due = cards
    .filter((card) => card.dueAt !== null && new Date(card.dueAt).getTime() <= time)
    .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  const fresh = cards
    .filter((card) => card.state === 'new')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return [...due, ...fresh];
}

function sides(card: Flashcard): { prompt: string; answer: string } {
  if (card.kind === 'cloze') {
    return {
      prompt: clozePrompt(card.front),
      answer: [clozeAnswer(card.front), card.back].filter(Boolean).join('\n\n'),
    };
  }
  return { prompt: card.front, answer: card.back };
}

/**
 * One session over the cards that were due when it opened (ADR-0259).
 *
 * The queue is fixed at mount: a card graded now is not re-queued by the pull
 * that follows the write, so the session cannot grow under the reader.
 */
export function ReviewSession({ deck, cards, store, onExit }: ReviewSessionProps) {
  const [queue] = useState(() => buildQueue(cards, new Date()));
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [counts, setCounts] = useState<Record<FlashcardGrade, number>>({
    1: 0,
    2: 0,
    3: 0,
    4: 0,
  });

  const current = queue[index];

  const grade = async (rating: FlashcardGrade) => {
    if (!current) return;
    setPending(true);
    try {
      await store.recordReview(current.id, rating);
      setCounts((previous) => ({ ...previous, [rating]: previous[rating] + 1 }));
      setIndex((value) => value + 1);
      setRevealed(false);
    } catch {
      toast.error(C.saveFailed);
    } finally {
      setPending(false);
    }
  };

  if (queue.length === 0) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 rounded-3xl border border-border/60 bg-card/60 p-8 text-center">
        <p className="text-base font-bold text-foreground">{C.reviewEmptyTitle}</p>
        <p className="max-w-[32ch] text-sm leading-relaxed text-muted-foreground">
          {C.reviewEmptyBody}
        </p>
        <Button type="button" variant="outline" onClick={onExit}>
          {C.backToDeck}
        </Button>
      </div>
    );
  }

  if (!current) {
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 rounded-3xl border border-border/60 bg-card/60 p-8 text-center">
        <p className="text-lg font-bold text-foreground">{C.reviewDoneTitle}</p>
        <p className="max-w-[36ch] text-sm leading-relaxed text-muted-foreground">
          {C.reviewDoneBody.replace('{count}', String(total))}
        </p>
        <Button type="button" onClick={onExit}>
          {C.backToDeck}
        </Button>
      </div>
    );
  }

  const { prompt, answer } = sides(current);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4" data-reviewing="true">
      <div className="flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onExit}>
          {C.backToDeck}
        </Button>
        <span className="text-xs font-bold text-muted-foreground">
          {C.reviewProgress
            .replace('{done}', String(index))
            .replace('{total}', String(queue.length))}
        </span>
      </div>

      <div
        className="flex min-h-[40vh] flex-col justify-center gap-6 rounded-3xl border border-border/60 bg-card/70 p-6 text-center sm:p-10"
        data-visual="flashcards-review-card"
      >
        <p className="text-xs font-bold tracking-wide text-muted-foreground">{deck.title}</p>
        <p className="whitespace-pre-wrap text-lg font-bold leading-relaxed text-foreground sm:text-xl">
          {prompt}
        </p>
        {revealed && answer !== '' && (
          <p
            className="whitespace-pre-wrap border-t border-border/50 pt-4 text-base leading-relaxed text-foreground/90"
            data-visual="flashcards-review-answer"
          >
            {answer}
          </p>
        )}
      </div>

      {revealed ? (
        <div
          role="group"
          aria-label={C.reviewTitle}
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {GRADES.map((option) => (
            <button
              key={option.rating}
              type="button"
              disabled={pending}
              onClick={() => void grade(option.rating)}
              className={cn(
                'h-12 cursor-pointer rounded-2xl text-sm font-bold ring-1 transition-safe disabled:cursor-wait disabled:opacity-60',
                option.className
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : (
        <Button type="button" onClick={() => setRevealed(true)} className="w-full">
          {C.reveal}
        </Button>
      )}
    </div>
  );
}
