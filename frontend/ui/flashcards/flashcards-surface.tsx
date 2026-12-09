'use client';

import '@/app/cards/app.css';
import { FlashcardsPageClient } from '@/frontend/ui/flashcards/flashcards-page-client';

/**
 * The flashcards surface, without the route frame: the route draws it inside
 * its layout, and the homepage will draw it under the strip.
 *
 * `embedded` keeps the open deck in state and out of the address bar, because
 * the tab's address is `/`.
 */
export function FlashcardsSurface({ embedded = false }: { embedded?: boolean }) {
  return (
    <div className="space-y-6 pb-8">
      <FlashcardsPageClient embedded={embedded} />
    </div>
  );
}
