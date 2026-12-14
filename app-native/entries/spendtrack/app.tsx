'use client';

import { AppProviders } from '../../app-providers';
import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { SpendtrackSurface } from '@/frontend/ui/spendtrack/spendtrack-surface';

/** `/spendtrack`: the route's own layout (app/spendtrack/(app)/layout.tsx). */
export function SpendtrackDocument() {
  return (
    <AppProviders>
      <AppShell>
        <SpendtrackSurface />
      </AppShell>
    </AppProviders>
  );
}
