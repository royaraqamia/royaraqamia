'use client';

import Link from 'next/link';
import { ArrowLeft, Sparkles, Wallet } from 'lucide-react';

import { Badge } from '@/frontend/ui/primitives/badge';
import { useAccountGate, useAccountScreen } from '@/frontend/state/use-account-list';
import { useMyUsage } from '@/frontend/state/plans/use-my-plan';
import { ACCOUNT_USAGE_COPY } from './account-usage-copy';

const PLAN_LABELS = {
  free: ACCOUNT_USAGE_COPY.planFree,
  pro: ACCOUNT_USAGE_COPY.planPro,
} as const;

/**
 * The member's plan at a glance. The per-item numbers moved to `/account/plan`,
 * where the whole allowance — counted actions and owned-item caps — is stated
 * together, so this card keeps only what the account row needs: which plan is
 * in force and the two ways to act on it. The link to that page is outside the
 * `state` guard: a failed read cannot take away the card's only door.
 *
 * Nothing renders for a visitor: the card is the account's own data, and the
 * pricing page is where a guest learns what a plan would give them.
 *
 * The words are `ACCOUNT_USAGE_COPY`, generated from
 * `shared/copy/account-usage.json`, so the app's card says the same thing
 * (ADR-0098). `docs/mobile/parity.json` lists the pair.
 */
export function UsageCard() {
  const gate = useAccountGate();
  const usage = useMyUsage(gate === 'member');
  const list = useAccountScreen<NonNullable<typeof usage.state>>({
    data: usage.state ? [usage.state] : null,
    answered: usage.state !== null,
    failed: usage.failed && !usage.state,
  });
  const state = usage.state;

  // The last allowance this device painted is the card while the session
  // resolves; the fresh read still waits for a live session (ADR-0268, #2399).
  // A visitor with nothing stored still gets no card.
  if (list.screen === 'guest') return null;
  if (list.screen === 'loading' && !state && gate !== 'member') return null;

  const loading = list.screen === 'loading';

  return (
    <section
      data-visual="usage-card"
      aria-label={ACCOUNT_USAGE_COPY.ariaLabel}
      className="rounded-2xl border border-border/50 bg-card/60 p-4 sm:p-5"
    >
      <header className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2.5 text-sm font-bold text-foreground sm:text-base">
          <Wallet className="size-4 shrink-0 text-primary" aria-hidden="true" />
          {ACCOUNT_USAGE_COPY.title}
        </span>
        {state ? (
          <Badge variant={state.unlimited || state.plan === 'pro' ? 'success' : 'secondary'}>
            {state.unlimited ? ACCOUNT_USAGE_COPY.unlimited : PLAN_LABELS[state.plan]}
          </Badge>
        ) : (
          loading && (
            <span
              data-visual="usage-loading"
              role="status"
              aria-busy="true"
              aria-label={ACCOUNT_USAGE_COPY.loading}
              className="h-5 w-20 shrink-0 rounded-full bg-muted/60 animate-pulse"
            />
          )
        )}
      </header>

      {list.screen === 'failed' && !state && (
        <p data-visual="usage-error" className="mt-3 text-xs text-muted-foreground">
          {ACCOUNT_USAGE_COPY.failed}{' '}
          <button
            type="button"
            onClick={() => void usage.reload()}
            className="font-bold text-primary underline-offset-4 hover:underline"
          >
            {ACCOUNT_USAGE_COPY.retry}
          </button>
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-bold">
        <Link
          href="/account/plan"
          className="inline-flex items-center gap-1.5 text-primary hover:underline underline-offset-4"
        >
          {ACCOUNT_USAGE_COPY.details}
          <ArrowLeft className="size-3.5" aria-hidden="true" />
        </Link>
        {state?.plan === 'free' && !state.unlimited && (
          <Link
            href="/pricing"
            className="inline-flex items-center gap-1.5 text-primary hover:underline underline-offset-4"
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            {ACCOUNT_USAGE_COPY.upgrade}
          </Link>
        )}
      </div>
    </section>
  );
}
