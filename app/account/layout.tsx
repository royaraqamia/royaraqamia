import './app.css';
import type { Metadata } from 'next';

import { AccountScreenScope } from '@/app/account/_components/account-screen-scope';
import { AccountSiteFooter } from '@/frontend/ui/account/account-site-footer';

export const metadata: Metadata = {
  title: 'حسابي',
  description: 'إدارة حسابك في رؤيَة رَقَميَّة: ملفَّك الشَّخصيّ وطلباتك وإعدادات الدُّخول.',
  robots: { index: false, follow: false },
};

/**
 * Left open to guests on purpose: `/account` renders a sign-in prompt in place
 * of the profile card so the mobile tab lands somewhere useful. Auth-only
 * children (e.g. `/account/submissions`) guard themselves on the client — the
 * session provider answers network failure as "never a logout" — and the views
 * that read server data degrade to their own inline needs-connection states.
 *
 * No `cookies()`/`headers()` call now exists in this subtree's own code, so the
 * whole subtree is static shells the service worker caches and an offline reload
 * paints the account chrome instead of `/offline` (ADR-0031's #448 amendment).
 * The shell's own version is read in `InstallSection`, beside the check that
 * uses it, not here.
 */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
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
