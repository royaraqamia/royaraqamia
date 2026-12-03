import { Check } from 'lucide-react';

import { FreePlanCta, PaidPlanCta, PlanViewerProvider } from '@/frontend/ui/plans/plan-ctas';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { formatCount } from '@/frontend/shared/format';
import type { PlanCatalog, UsageLimit } from '@/shared/contracts/plans';

const FREE = 'free' as const;
const PRO = 'pro' as const;

const TURN_KEY = 'chat.agent.turn';

/** The catalogue's price, as the plan cards and the subscribe form print it. */
export function planPriceLabel(cents: number, currency: string): string {
  const amount = cents / 100;
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return currency === 'USD' ? `$${formatted}` : `${formatted} ${currency}`;
}

function capOf(catalog: PlanCatalog, key: string, plan: typeof FREE | typeof PRO): number {
  const counter = catalog.counters.find((entry) => entry.key === key);
  if (!counter) return 0;
  return plan === PRO ? counter.proCap : counter.freeCap;
}

function limitOf(catalog: PlanCatalog, key: string, plan: typeof FREE | typeof PRO): number {
  const limit = catalog.limits.find((entry) => entry.key === key);
  if (!limit) return 0;
  return plan === PRO ? limit.proCap : limit.freeCap;
}

function secondaryCapOf(counter: UsageLimit | undefined, plan: typeof FREE | typeof PRO): number {
  if (!counter) return 0;
  return plan === PRO ? (counter.secondaryProCap ?? 0) : (counter.secondaryFreeCap ?? 0);
}

function turnLine(catalog: PlanCatalog, plan: typeof FREE | typeof PRO): string {
  const counter = catalog.counters.find((entry) => entry.key === TURN_KEY);
  if (plan === PRO) {
    return `${formatCount(secondaryCapOf(counter, PRO))} طلب AI شهريًّا بلا حد يومي.`;
  }
  return `${formatCount(capOf(catalog, TURN_KEY, FREE))} طلبات AI يوميًّا، و${formatCount(secondaryCapOf(counter, FREE))} طلبًا شهريًّا.`;
}

/**
 * Connected apps are one pool per direction (ADR-0155), and the card states one
 * number for them: the smaller of the two, so a direction that falls behind
 * cannot leave the page promising more than the product enforces.
 */
function mcpLine(catalog: PlanCatalog, plan: typeof FREE | typeof PRO): string {
  if (plan === FREE) return 'يمكنك ربط تطبيق خارجي واحد فقط.';

  const inbound = limitOf(catalog, 'mcp_inbound_apps', plan);
  const outbound = limitOf(catalog, 'mcp_outbound_apps', plan);
  return `يمكنك ربط ${formatCount(Math.min(inbound, outbound))} تطبيقات خارجيَّة.`;
}

/**
 * The public pricing page. The assistant's allowance and the connected-app
 * ceiling come from the plan catalog (`usage_limits`, `plan_limits`), so the
 * page cannot promise a number the product does not enforce (ADR-0093). The
 * per-service item caps and the per-turn app calls are deliberately absent:
 * a member meets them where they are measured, and a refusal names what is left.
 */
export function PricingView({ catalog }: { catalog: PlanCatalog }) {
  const { settings } = catalog;

  return (
    <div className="space-y-10 pb-6 sm:space-y-12">
      <header className="text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>خطط التَّسعير</SectionTitleHighlight>
        </SectionTitle>
      </header>

      <PlanViewerProvider>
        <section aria-label="الخطتان" className="grid gap-4 sm:grid-cols-2">
          {/* Free */}
          <div
            role="group"
            aria-label="الخطَّة المجانيَّة"
            className="flex flex-col rounded-3xl border border-border/60 bg-card/80 p-6"
          >
            <p className="flex items-baseline gap-1.5 text-3xl font-black tracking-tight">
              <SectionTitleHighlight>$0</SectionTitleHighlight>
            </p>

            <ul className="mt-4 flex-1 space-y-2 text-sm text-muted-foreground">
              <PlanPoint>{turnLine(catalog, FREE)}</PlanPoint>
              <PlanPoint>{mcpLine(catalog, FREE)}</PlanPoint>
            </ul>

            <FreePlanCta />
          </div>

          {/* Paid */}
          <div
            role="group"
            aria-label="الخطَّة المدفوعة"
            className="relative flex flex-col rounded-3xl border border-primary/30 bg-linear-to-b from-primary/5 to-transparent p-6"
          >
            <span className="absolute -top-3 start-6 rounded-full border border-primary/30 bg-background px-3 py-1 text-[11px] font-bold text-primary">
              موصَى به لك
            </span>

            <p className="flex items-baseline gap-1.5 text-3xl font-black tracking-tight">
              <SectionTitleHighlight>
                {planPriceLabel(settings.priceCents, settings.currency)}
              </SectionTitleHighlight>
            </p>

            <ul className="mt-4 flex-1 space-y-2 text-sm text-muted-foreground">
              <PlanPoint>{turnLine(catalog, PRO)}</PlanPoint>
              <PlanPoint>{mcpLine(catalog, PRO)}</PlanPoint>
              <PlanPoint>
                عند نفاد الرَّصيد الأساسي قبل انتهاء الشَّهر، يمكنك تعبئة {formatCount(150)} طلبًا إضافيًّا
                بـ {planPriceLabel(500, settings.currency)} فقط، قابلة للتَّجديد ودون مهلة صلاحيَّة.
              </PlanPoint>
            </ul>

            <PaidPlanCta />
          </div>
        </section>
      </PlanViewerProvider>
    </div>
  );
}

function PlanPoint({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}
