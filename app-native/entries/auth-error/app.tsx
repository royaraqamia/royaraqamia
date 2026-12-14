'use client';

import AuthErrorPage from '@/app/auth/error/page';
import { AppProviders } from '../../app-providers';

/** `/auth/error` (#2509): the site's failed-provider return page. */
export function AuthErrorDocument() {
  return (
    <AppProviders>
      <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
        <main
          id="main-content"
          className="relative z-10 flex flex-1 items-center justify-center px-4 py-24"
        >
          <AuthErrorPage />
        </main>
      </div>
    </AppProviders>
  );
}
