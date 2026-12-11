import type { Metadata } from 'next';

import { DeckPageClient } from '@/frontend/ui/flashcards/deck-page-client';

export const metadata: Metadata = {
  title: 'مجموعة بطاقات',
  description: 'بطاقات مجموعة واحدة، وإجراءاتها، وطريقها إلى المراجعة.',
  robots: { index: false, follow: false },
};

/**
 * One deck is a page of its own (ADR-0266): the URL names it, the floating back
 * control returns to the deck list, and the document underneath is the same
 * data-free shell a guest and a member receive — the Local Store paints it.
 */
export default async function DeckPage({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  return <DeckPageClient deckId={deckId} />;
}
