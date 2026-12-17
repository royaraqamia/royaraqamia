'use client';

import { AppProviders } from '../../app-providers';
import { ShellRouter } from '../../shell-router';

/** The one persistent provider stack and router for the bundled app (ADR-0287). */
export function ShellApp() {
  return (
    <AppProviders>
      <ShellRouter />
    </AppProviders>
  );
}
