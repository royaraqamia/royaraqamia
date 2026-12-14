'use client';

import LoginPage from '@/app/auth/login/page';
import { AppProviders } from '../../app-providers';

/**
 * `/auth/login` (#2509): the site's own sign-in card, drawn by the same
 * component, with the bundled auth seam behind its `login()` and provider calls.
 */
export function LoginDocument() {
  return (
    <AppProviders>
      <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
        <main
          id="main-content"
          className="relative z-10 flex flex-1 items-center justify-center px-4 py-24"
        >
          <LoginPage />
        </main>
      </div>
    </AppProviders>
  );
}
