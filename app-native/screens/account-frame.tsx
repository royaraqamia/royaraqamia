'use client';

import type { ReactNode } from 'react';

import { AccountScreenScope } from '@/app/account/_components/account-screen-scope';
import { AccountSiteFooter } from '@/frontend/ui/account/account-site-footer';

/**
 * The account subtree's layout frame (#2507): `app/account/layout.tsx`'s
 * wrapper, the screen-scope registration and the site footer. Every account
 * document draws its screen inside this frame, so the site's and the app
 * target's account screens share one layout decision.
 */
export function AccountFrame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[var(--roy-page-height)] bg-background text-foreground flex flex-col">
      <AccountScreenScope />
      <main id="main-content" className="flex-1 pt-6">
        <div className="mx-auto w-full max-w-3xl px-4 pb-16">{children}</div>
      </main>
      <AccountSiteFooter />
    </div>
  );
}
