'use client';

import { AppProviders } from '../../app-providers';
import { SharedDeckLive } from '@/frontend/ui/flashcards/shared-deck-live';

/** `/cards/shared/[token]`: a shared deck's last-seen preview, with a stale marker (#2510). */
export function CardsSharedDocument({ token }: { token: string }) {
  return (
    <AppProviders>
      <SharedDeckLive token={token} />
    </AppProviders>
  );
}
