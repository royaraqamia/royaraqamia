'use client';
import '@/app/cards/app.css';

import { ReviewPageClient } from '@/frontend/ui/flashcards/review-page-client';

/** '/cards/[deckId]/review' (#2505): one deck's review sitting (ADR-0266). */
export function CardsReviewDocument({ deckId }: { deckId: string }) {
  return <ReviewPageClient deckId={deckId} />;
}
