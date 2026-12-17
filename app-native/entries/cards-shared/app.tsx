'use client';
import '@/app/cards/app.css';

import { SharedDeckLive } from '@/frontend/ui/flashcards/shared-deck-live';

/** `/cards/shared/[token]`: a shared deck's last-seen preview, with a stale marker (#2510). */
export function CardsSharedDocument({ token }: { token: string }) {
  return <SharedDeckLive token={token} />;
}
