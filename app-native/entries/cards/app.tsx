'use client';
import '@/app/cards/app.css';

import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { FlashcardsSurface } from '@/frontend/ui/flashcards/flashcards-surface';

/** `/cards`: the route's own layout (app/cards/(app)/layout.tsx). */
export function CardsDocument() {
  return (
    <AppShell>
      <FlashcardsSurface />
    </AppShell>
  );
}
