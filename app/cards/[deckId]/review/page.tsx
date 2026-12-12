import type { Metadata } from 'next';

import { ReviewPageClient } from '@/frontend/ui/flashcards/review-page-client';
import { DECK_WEIGHT_SAMPLE_ID } from '@/frontend/ui/flashcards/deck-weight-sample';

export const metadata: Metadata = {
  title: 'مراجعة بطاقات',
  description: 'جلسة مراجعة على بطاقات مجموعة واحدة.',
  robots: { index: false, follow: false },
};

/** The review's sample, priced beside the deck's (#2390). */
export function generateStaticParams() {
  return [{ deckId: DECK_WEIGHT_SAMPLE_ID }];
}

/** A review sitting is a page of its own, so a reload resumes at the deck. */
export default async function DeckReviewPage({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  return <ReviewPageClient deckId={deckId} />;
}
