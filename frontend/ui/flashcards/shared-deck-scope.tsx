'use client';

import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { flashcardsSharedScope } from './flashcards-screen-scope';

/** The public shared-deck preview registers its page without becoming client-side itself. */
export function SharedDeckScope() {
  useScreenScope(flashcardsSharedScope());
  return null;
}
