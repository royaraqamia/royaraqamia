import type { Metadata } from 'next';

import { DeckPageClient } from '@/frontend/ui/flashcards/deck-page-client';
import { DECK_WEIGHT_SAMPLE_ID } from '@/frontend/ui/flashcards/deck-weight-sample';

export const metadata: Metadata = {
  title: 'مجموعة بطاقات',
  description: 'بطاقات مجموعة واحدة، وإجراءاتها، وطريقها إلى المراجعة.',
  robots: { index: false, follow: false },
};

/**
 * The sample the weight gates price (#2390): the shell every deck id draws.
 * Prerendering one path gives `perf:check` an artifact and the live audit a
 * document the origin serves; any other id still renders on demand.
 */
export function generateStaticParams() {
  return [{ deckId: DECK_WEIGHT_SAMPLE_ID }];
}

/**
 * One deck is a page of its own (ADR-0266): the URL names it, the floating back
 * control returns to the deck list, and the document underneath is the same
 * data-free shell a guest and a member receive — the Local Store paints it.
 */
export default async function DeckPage({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  return <DeckPageClient deckId={deckId} />;
}
