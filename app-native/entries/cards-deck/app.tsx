'use client';
import '@/app/cards/app.css';

import { DeckPageClient } from '@/frontend/ui/flashcards/deck-page-client';

/** '/cards/[deckId]' (#2505): one deck (ADR-0266). */
export function CardsDeckDocument({ deckId }: { deckId: string }) {
  return <DeckPageClient deckId={deckId} />;
}
