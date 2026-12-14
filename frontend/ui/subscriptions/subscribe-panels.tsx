'use client';

import Link from 'next/link';
import { Lock } from 'lucide-react';

import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { SubscribePageHeading } from './subscribe-page-heading';

/**
 * The two panels `/pricing/subscribe` shows instead of the form: a guest is
 * asked to sign in, and a member who already has an open request sees its
 * reference code. They live here so the server page and the bundled app
 * document draw the same screen from the same component (#2507).
 */
export function SubscribeGuestPanel() {
  return (
    <section className="flex flex-col items-center gap-3 rounded-3xl border border-border/60 bg-card/70 p-6 text-center sm:p-8">
      <SubscribePageHeading />
      <div className="flex size-12 items-center justify-center rounded-full border border-border/40 bg-muted/60 text-muted-foreground/80 shadow-inner">
        <Lock size={20} aria-hidden="true" />
      </div>
      <p className="text-sm leading-7 text-muted-foreground">
        سجِّل الدُّخول أولًا — الاشتراك يُفعَّل على حسابك.
      </p>
      <SignInCta href="/auth/login?redirect=/pricing/subscribe">تسجيل الدُّخول</SignInCta>
    </section>
  );
}

export function SubscribeOpenRequestPanel({ referenceCode }: { referenceCode: string }) {
  return (
    <section className="rounded-3xl border border-border/60 bg-card/70 p-6 text-center sm:p-8">
      <SubscribePageHeading />
      <p className="mt-2 text-sm text-muted-foreground">
        طلبك قيد المراجعة — سنتواصل معك لتفعيل الخطَّة.
      </p>
      <p dir="ltr" className="mt-3 font-mono text-lg font-bold tracking-wide text-foreground">
        {referenceCode}
      </p>
      <Link
        href="/account/plan"
        className="mt-6 inline-flex rounded-xl border border-border/60 px-4 py-2 text-sm font-bold text-foreground transition-colors hover:border-primary/40"
      >
        حالة خطَّتي
      </Link>
    </section>
  );
}
