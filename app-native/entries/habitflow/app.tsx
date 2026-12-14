'use client';

import { AppProviders } from '../../app-providers';
import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { MotionRoot } from '@/frontend/ui/MotionRoot';
import { HabitflowSurface } from '@/frontend/ui/habitflow/habitflow-surface';

/** `/habitflow`: the route's own layout — AppShell around the motion root (app/habitflow/(app)/layout.tsx). */
export function HabitflowDocument() {
  return (
    <AppProviders>
      <AppShell>
        <MotionRoot>
          <HabitflowSurface />
        </MotionRoot>
      </AppShell>
    </AppProviders>
  );
}
