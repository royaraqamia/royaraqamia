'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { DeckSharePreview } from '@/shared/contracts/flashcards';
import { copySharedDeck } from '@/frontend/api/flashcards';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface SharedDeckAddProps {
  token: string;
  preview: DeckSharePreview;
  /** The public sample has no server row: it is added to this device instead. */
  sample?: boolean;
}

/**
 * "Add to my decks" on a public preview (ADR-0259, phase 6).
 *
 * A member's copy is one server transaction: the deck and its cards land
 * together and the ceiling is priced against the receiver. A visitor has no
 * account to write to, so the snapshot goes into the guest store — at most one
 * deck and five cards — and a later sign-in claims it like any other guest deck.
 * The public sample (`sample`) has no server row at all, so it always takes the
 * local path, signed in or not (#2356).
 */
export function SharedDeckAdd({ token, preview, sample = false }: SharedDeckAddProps) {
  const router = useRouter();
  const { ready, isSignedIn, store, pull } = useFlashcards();
  const [pending, setPending] = useState(false);

  const add = async () => {
    if (!store) return;
    setPending(true);
    try {
      if (isSignedIn && !sample) {
        const copied = await copySharedDeck(token);
        await pull();
        router.push(`/cards?deck=${encodeURIComponent(copied.deckId)}`);
      } else {
        const deck = await store.importSharedDeck(preview);
        router.push(`/cards?deck=${encodeURIComponent(deck.id)}`);
      }
    } catch (error) {
      showActionError(error, C.sharedCopyFailed);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <HeroCtaButton
        type="button"
        isLoading={pending}
        disabled={!ready}
        onClick={() => void add()}
        className="w-full"
        data-visual="flashcards-shared-add"
      >
        {pending ? C.addingSharedDeck : C.addSharedDeck}
      </HeroCtaButton>
      {!isSignedIn && !sample && ready ? (
        <p className="text-center text-xs leading-relaxed text-muted-foreground">
          {C.addSharedDeckGuest}
        </p>
      ) : null}
    </div>
  );
}
