'use client';

import { AppProviders } from '../../app-providers';
import { ReviewPageClient } from '@/frontend/ui/flashcards/review-page-client';

/** '/cards/[deckId]/review' (#2505): one deck's review sitting (ADR-0266). */
export function CardsReviewDocument({ deckId }: { deckId: string }) {
  return (
    <AppProviders>
      <ReviewPageClient deckId={deckId} />
    </AppProviders>
  );
}
