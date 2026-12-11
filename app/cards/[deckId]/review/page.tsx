import type { Metadata } from 'next';

import { ReviewPageClient } from '@/frontend/ui/flashcards/review-page-client';

export const metadata: Metadata = {
  title: 'مراجعة بطاقات',
  description: 'جلسة مراجعة على بطاقات مجموعة واحدة.',
  robots: { index: false, follow: false },
};

/** A review sitting is a page of its own, so a reload resumes at the deck. */
export default async function DeckReviewPage({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  return <ReviewPageClient deckId={deckId} />;
}
