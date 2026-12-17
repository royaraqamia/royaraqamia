'use client';

import { Lock, RotateCw } from 'lucide-react';

import { PLAN_CARD_COPY } from './plan-card-copy';

import { Badge } from '@/frontend/ui/primitives/badge';
import { Button } from '@/frontend/ui/primitives/button';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { useAccountGate, useAccountScreen } from '@/frontend/state/use-account-list';
import { usePlanPage } from '@/frontend/state/plans/use-my-plan';
import { formatCount, formatHijriDate } from '@/frontend/shared/format';
import type {
  MyPlan,
  PlanActivationMethod,
  UsageCounterState,
  UsageState,
} from '@/shared/contracts/plans';

const PLAN_LABELS = { free: PLAN_CARD_COPY.planFree, pro: PLAN_CARD_COPY.planPro } as const;

const METHOD_LABELS: Record<PlanActivationMethod, string> = {
  shamcash: PLAN_CARD_COPY.methodShamcash,
  efendim: PLAN_CARD_COPY.methodEfendim,
  other: PLAN_CARD_COPY.methodOther,
};

function formatMoney(cents: number, currency: string): string {
  const amount = cents / 100;
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return currency === 'USD' ? `$${formatted}` : `${formatted} ${currency}`;
}

/** One of the assistant's two windows, as the card draws it. */
export interface AiRequestBar {
  key: UsageCounterState['key'];
  label: string;
  used: number;
  cap: number;
  /** [used] as a whole percentage of [cap], capped at 100. */
  share: number;
}

const AI_REQUEST_KEY = 'chat.agent.turn';

const AI_WINDOWS = [
  { window: 'daily', label: PLAN_CARD_COPY.dailyWindowLabel },
  { window: 'monthly', label: PLAN_CARD_COPY.monthlyWindowLabel },
] as const;

/**
 * The assistant is metered in two windows at once. The card used to list them
 * as two identically labelled rows, which read as a duplicate; it now draws one
 * labelled block with a small label per bar. Every other counted action is
 * deliberately absent: it is metered where it happens, and the plan card is
 * about the plan, not a second activity log. A cap of zero is an Admin's
 * unlimited placeholder and has no bar to fill.
 */
export function aiRequestBars(counters: UsageCounterState[]): AiRequestBar[] {
  return AI_WINDOWS.flatMap(({ window, label }) => {
    const counter = counters.find(
      (entry) => entry.key.startsWith(AI_REQUEST_KEY) && entry.window === window && entry.cap > 0
    );
    return counter
      ? [
          {
            key: counter.key,
            label,
            used: counter.used,
            cap: counter.cap,
            share: Math.min(100, Math.round((counter.used / counter.cap) * 100)),
          },
        ]
      : [];
  });
}

/**
 * The empty history is a sentence about the plan in force, not about the
 * missing rows. A comped or unlimited member has no payment to show, but
 * naming the free plan would be a false statement about what they hold — so
 * each state reads its own key and no plan is described by another's words.
 */
function emptyHistoryCopy(state: UsageState): string {
  if (state.plan !== 'pro' && !state.unlimited) {
    return PLAN_CARD_COPY.historyEmpty.replace('{plan}', PLAN_CARD_COPY.planFree);
  }
  if (state.expiresAt) {
    return PLAN_CARD_COPY.historyEmptyActive.replace('{date}', formatHijriDate(state.expiresAt));
  }
  // An Admin holds no plan row, so there is no expiry to name. Never fall
  // through to the free sentence here: that is the claim this state rejects.
  return PLAN_CARD_COPY.historyEmptyUnlimited;
}

/**
 * The page: its title, then the member's plan or the state that stands in for it.
 * The heading lives here rather than in `page.tsx` so the app's screen can draw
 * the same sentence from the same generated copy (ADR-0098), and the route stays
 * a data-free shell (#448).
 */
export function PlanView() {
  return (
    <div className="space-y-6">
      <header data-visual="plan-title" className="mb-10 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>{PLAN_CARD_COPY.pageTitle}</SectionTitleHighlight>
        </SectionTitle>
      </header>

      <PlanBody />
    </div>
  );
}

/**
 * The member's plan and every activation behind it. The view owns the guard
 * (as the other `/account` children do), so the document is a data-free shell
 * and a guest is pointed at sign-in rather than at an empty history.
 */
function PlanBody() {
  const gate = useAccountGate();
  const { plan, failed, reload, usage } = usePlanPage(gate === 'member');
  const list = useAccountScreen<MyPlan>({
    data: plan ? [plan] : null,
    answered: plan !== null,
    failed: failed && !plan,
  });

  if (list.screen === 'loading') {
    return (
      <div
        data-visual="plan-loading"
        className="roy-skeletons"
        aria-busy="true"
        aria-label={PLAN_CARD_COPY.loadingLabel}
      >
        <div className="roy-skeleton roy-skeleton--block-1" />
        <div className="roy-skeleton roy-skeleton--block-2" />
      </div>
    );
  }

  if (list.screen === 'guest') {
    return (
      <section data-visual="plan-card" className="roy-card items-center text-center">
        <div data-visual="plan-mark" className="roy-guest-mark">
          <Lock className="roy-glyph roy-glyph--md" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p data-visual="plan-sign-in-title" className="text-base font-bold text-foreground">
            {PLAN_CARD_COPY.signInTitle}
          </p>
          <p data-visual="plan-sign-in-body" className="text-xs text-muted-foreground sm:text-sm">
            {PLAN_CARD_COPY.signInBody}
          </p>
        </div>
        <SignInCta
          href={`/auth/login?redirect=${encodeURIComponent('/account/plan')}`}
          className="mt-1 w-full sm:w-auto"
          visual="plan-cta"
        >
          {PLAN_CARD_COPY.signIn}
        </SignInCta>
      </section>
    );
  }

  if (list.screen === 'failed') {
    return (
      <section data-visual="plan-error" className="roy-card text-center">
        <p role="alert" className="text-sm text-muted-foreground">
          {PLAN_CARD_COPY.failed}
        </p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          <RotateCw className="roy-glyph roy-glyph--sm" aria-hidden="true" />
          {PLAN_CARD_COPY.retry}
        </Button>
      </section>
    );
  }

  if (list.screen !== 'rows') return null;
  const activePlan = list.rows[0];
  if (!activePlan) return null;

  const { state, activations } = activePlan;

  const aiBars = aiRequestBars(usage?.counters ?? []);

  return (
    <div data-visual="plan-body" className="space-y-4">
      <section aria-label={PLAN_CARD_COPY.cardLabel} className="roy-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-fluid-small font-bold text-foreground">{PLAN_CARD_COPY.cardTitle}</p>
          <Badge variant={state.unlimited || state.plan === 'pro' ? 'success' : 'secondary'}>
            {state.unlimited ? PLAN_CARD_COPY.unlimited : PLAN_LABELS[state.plan]}
          </Badge>
        </div>

        {aiBars.length > 0 && (
          <section
            data-visual="plan-ai-requests"
            aria-label={PLAN_CARD_COPY.aiRequestsTitle}
            className="space-y-2"
          >
            <h2 className="text-fluid-small font-bold text-foreground">
              {PLAN_CARD_COPY.aiRequestsTitle}
            </h2>
            <ul className="space-y-2">
              {aiBars.map((bar) => (
                <li key={bar.key} data-visual="plan-ai-request-row" className="space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-fluid-xs text-muted-foreground">{bar.label}</span>
                    <span className="roy-row-value">
                      {formatCount(bar.used)} / {formatCount(bar.cap)}
                    </span>
                  </div>
                  <div className="roy-progress">
                    <div
                      role="progressbar"
                      aria-label={`${PLAN_CARD_COPY.aiRequestsTitle} ${bar.label}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={bar.share}
                      className="roy-progress-track"
                    >
                      <div
                        className="roy-progress-fill"
                        style={{ transform: `scaleX(${bar.share / 100})` }}
                        aria-hidden="true"
                      />
                    </div>
                    <span className="roy-progress-value">{formatCount(bar.share)}%</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(state.topupRemaining ?? 0) > 0 && (
          <p className="text-fluid-xs text-muted-foreground">
            {PLAN_CARD_COPY.topupLine.replace('{count}', formatCount(state.topupRemaining ?? 0))}
          </p>
        )}

        {state.unlimited && (
          <p className="text-fluid-small font-bold text-foreground">{PLAN_CARD_COPY.unlimited}</p>
        )}

        {state.plan === 'pro' && state.expiresAt && (
          <p className="text-fluid-xs text-muted-foreground">
            {PLAN_CARD_COPY.expires.replace('{date}', formatHijriDate(state.expiresAt))}
          </p>
        )}
      </section>

      <section aria-label={PLAN_CARD_COPY.historyTitle} className="space-y-2">
        <h2 className="text-sm font-bold text-foreground sm:text-base">
          {PLAN_CARD_COPY.historyTitle}
        </h2>

        {activations.length === 0 ? (
          <p className="rounded-2xl border border-border/50 bg-card/60 p-4 text-sm text-muted-foreground">
            {emptyHistoryCopy(state)}
          </p>
        ) : (
          <ul className="space-y-2">
            {activations.map((activation) => (
              <li
                key={activation.id}
                className="rounded-2xl border border-border/50 bg-card/60 p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-foreground">
                    {formatMoney(activation.amountCents, activation.currency)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {METHOD_LABELS[activation.method]}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {PLAN_CARD_COPY.activatedLine
                    .replace('{activated}', formatHijriDate(activation.activatedAt))
                    .replace('{expires}', formatHijriDate(activation.expiresAt))}
                </p>
                {activation.note && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {PLAN_CARD_COPY.noteLine.replace('{note}', activation.note)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
