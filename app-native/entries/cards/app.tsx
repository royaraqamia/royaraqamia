'use client';

import { AppProviders } from '../../app-providers';
import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { FlashcardsSurface } from '@/frontend/ui/flashcards/flashcards-surface';

/** `/cards`: the route's own layout (app/cards/(app)/layout.tsx). */
export function CardsDocument() {
  return (
    <AppProviders>
      <AppShell>
        <FlashcardsSurface />
      </AppShell>
    </AppProviders>
  );
}
