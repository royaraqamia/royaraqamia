'use client';
import '@/app/auth/app.css';

import LoginPage from '@/app/auth/login/page';

/**
 * `/auth/login` (#2509): the site's own sign-in card, drawn by the same
 * component, with the bundled auth seam behind its `login()` and provider calls.
 */
export function LoginDocument() {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
      <main
        id="main-content"
        className="relative z-10 flex flex-1 items-center justify-center px-4 py-24"
      >
        <LoginPage />
      </main>
    </div>
  );
}
