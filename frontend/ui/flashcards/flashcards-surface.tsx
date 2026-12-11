'use client';

import '@/app/cards/app.css';
import { FlashcardsPageClient } from '@/frontend/ui/flashcards/flashcards-page-client';

/**
 * The flashcards surface, without the route frame: the route draws it inside
 * its layout, and the homepage draws it under the strip. The deck list is the
 * same screen in both places; a deck itself is a page of its own (`/cards/[id]`).
 */
export function FlashcardsSurface() {
  return (
    <div className="space-y-6 pb-8">
      <FlashcardsPageClient />
    </div>
  );
}
