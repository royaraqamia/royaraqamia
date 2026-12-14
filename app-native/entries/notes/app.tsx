'use client';

import { AppProviders } from '../../app-providers';
import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { NotesSurface } from '@/frontend/ui/notes/notes-surface';

/** `/notes`: the route's own layout (app/notes/(app)/layout.tsx). */
export function NotesDocument() {
  return (
    <AppProviders>
      <AppShell>
        <NotesSurface />
      </AppShell>
    </AppProviders>
  );
}
