import { Layers } from 'lucide-react';

import { DECK_SHARE_SAMPLE_CARDS } from '@/shared/contracts/flashcards-constants';
import type { DeckSharePreview } from '@/shared/contracts/flashcards';
import { CardText } from './card-text';
import { clozePrompt } from './cloze';
import { FLASHCARDS_COPY as C } from './flashcards-copy';
import { SharedDeckAdd } from './shared-deck-add';
import { SharedDeckScope } from './shared-deck-scope';

interface SharedDeckPreviewProps {
  token: string;
  preview: DeckSharePreview;
  /** The repository's public sample (#2356): the copy adds it to this device. */
  sample?: boolean;
}

/**
 * The public face of a share link (ADR-0259, phase 6): the snapshot's title,
 * description, count and a sample, then "add to my decks". A server component —
 * the page has the snapshot already, and nothing here is stateful.
 */
export function SharedDeckPreview({ token, preview, sample = false }: SharedDeckPreviewProps) {
  const shownCards = preview.cards.slice(0, DECK_SHARE_SAMPLE_CARDS);
  const remaining = preview.cards.length - shownCards.length;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10">
      <SharedDeckScope />
      <section className="rounded-3xl border border-border/60 bg-card/70 p-6 sm:p-8">
        <div className="flex items-center gap-2 text-xs font-bold text-primary">
          <Layers className="size-4" aria-hidden="true" />
          {C.sharedEyebrow}
        </div>
        <h1 className="mt-2 text-2xl font-black tracking-tight text-foreground">
          {preview.title || C.title}
        </h1>
        {preview.description !== '' ? (
          <CardText
            markdown={preview.description}
            className="mt-2 text-sm leading-relaxed text-muted-foreground"
          />
        ) : null}
        <span className="mt-3 inline-block rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
          {C.sharedCards.replace('{count}', String(preview.cardCount))}
        </span>

        {shownCards.length > 0 ? (
          <ul role="list" className="mt-6 space-y-2">
            {shownCards.map((card, index) => (
              <li key={index} className="rounded-2xl border border-border/60 bg-background/60 p-4">
                <CardText
                  markdown={card.kind === 'cloze' ? clozePrompt(card.front) : card.front}
                  className="text-sm font-bold text-foreground"
                />
                {card.back !== '' ? (
                  <CardText markdown={card.back} className="mt-1 text-xs text-muted-foreground" />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {remaining > 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {C.sharedSampleMore.replace('{count}', String(remaining))}
          </p>
        ) : null}

        <div className="mt-6 border-t border-border/50 pt-5">
          <SharedDeckAdd token={token} preview={preview} sample={sample} />
          <p className="mt-3 text-center text-[11px] leading-relaxed text-muted-foreground">
            {sample ? C.sharedSampleNote : C.sharedSnapshotNote}
          </p>
        </div>
      </section>
    </main>
  );
}
