'use client';
import '@/app/calculator/app.css';

import { AppShell } from '@/frontend/ui/app-shell/app-shell';
import { CalculatorSurface } from '@/frontend/ui/calculator/calculator-surface';

/** `/calculator`: the route's own layout (app/calculator/(app)/layout.tsx). */
export function CalculatorDocument() {
  return (
    <AppShell>
      <CalculatorSurface />
    </AppShell>
  );
}
