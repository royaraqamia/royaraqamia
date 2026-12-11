'use client';

import { Layers, Plus, Upload } from 'lucide-react';

import type { FlashcardDeck } from '@/shared/contracts/flashcards';
import { stripMarkdown } from '@/shared/reading-time';
import { Button } from '@/frontend/ui/primitives/button';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

export type DeckCounts = Record<string, { due: number; new: number }>;

interface DeckListProps {
  decks: FlashcardDeck[];
  counts: DeckCounts;
  onOpen: (id: string) => void;
  onCreate: () => void;
  /** The other way to make a deck: an Anki package. */
  onImport?: () => void;
  importing?: boolean;
}

/** The product's first screen: one row per deck, with what is waiting in it. */
export function DeckList({
  decks,
  counts,
  onOpen,
  onCreate,
  onImport,
  importing = false,
}: DeckListProps) {
  if (decks.length === 0) {
    return (
      <div
        data-visual="flashcards-empty"
        className="flex min-h-[45vh] flex-col items-center justify-center gap-4 rounded-3xl border border-border/60 bg-card/60 p-8 text-center"
      >
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/20">
          <Layers className="size-7" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <p className="text-base font-bold text-foreground">{C.decksEmptyTitle}</p>
          <p className="mx-auto max-w-[32ch] text-sm leading-relaxed text-muted-foreground">
            {C.decksEmptyBody}
          </p>
        </div>
        <div className="flex flex-col items-center gap-2 sm:flex-row">
          <Button type="button" onClick={onCreate}>
            <Plus className="size-4" aria-hidden="true" />
            {C.newDeck}
          </Button>
          {onImport ? (
            <Button type="button" variant="outline" isLoading={importing} onClick={onImport}>
              {!importing && <Upload className="size-4" aria-hidden="true" />}
              {importing ? C.importRunning : C.importDeck}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section aria-label={C.decksHeading} className="space-y-3">
      <h2 className="text-sm font-bold text-muted-foreground">{C.decksHeading}</h2>
      <ul role="list" className="grid gap-3 sm:grid-cols-2">
        {decks.map((deck) => {
          const count = counts[deck.id] ?? { due: 0, new: 0 };
          const description = stripMarkdown(deck.description).trim();
          return (
            <li key={deck.id}>
              <button
                type="button"
                data-deck-id={deck.id}
                onClick={() => onOpen(deck.id)}
                className="flex h-full w-full flex-col gap-2 rounded-3xl border border-border/60 bg-card/70 p-5 text-start transition-safe hover:border-primary/30 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate text-base font-bold text-foreground">
                    {deck.title || C.title}
                  </span>
                  {count.due > 0 ? (
                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold text-primary">
                      {count.due} {C.dueBadge}
                    </span>
                  ) : count.new > 0 ? (
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                      {count.new} {C.newBadge}
                    </span>
                  ) : null}
                </span>
                {description !== '' && (
                  <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {description}
                  </span>
                )}
                <span className="mt-auto text-[11px] text-muted-foreground/80">
                  {C.toReview.replace('{count}', String(count.due + count.new))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
