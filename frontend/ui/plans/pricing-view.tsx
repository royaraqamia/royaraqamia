import { Check } from 'lucide-react';

import { FreePlanCta, PaidPlanCta, PlanViewerProvider } from '@/frontend/ui/plans/plan-ctas';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { formatCount } from '@/frontend/shared/format';
import { CHAT_APP_CALLS_PER_TURN, CHAT_VOICE_NOTE_MAX_MS } from '@/shared/contracts/chat';
import type { PlanCatalog, UsageLimit } from '@/shared/contracts/plans';

const FREE = 'free' as const;
const PRO = 'pro' as const;

/**
 * MCP is the one owned-item cap the page states on its own line. The old
 * combined key is kept for old ledgers; the two live caps are per direction.
 */
const MCP_KEYS = ['mcp_connected_apps', 'mcp_inbound_apps', 'mcp_outbound_apps'];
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

/**
 * The one number every owned-item cap shares — the value the "every service"
 * sentence prints. MCP is excluded because its allowance is per direction and
 * is stated on its own line.
 */
export function itemCapOf(catalog: PlanCatalog, plan: typeof FREE | typeof PRO): number {
  const caps = catalog.limits
    .filter((limit) => !MCP_KEYS.includes(limit.key))
    .map((limit) => (plan === PRO ? limit.proCap : limit.freeCap));

  return caps.length === 0 ? 0 : Math.min(...caps);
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
    return `${formatCount(secondaryCapOf(counter, PRO))} سؤال شهرياً بلا حد يومي.`;
  }
  return `${formatCount(capOf(catalog, TURN_KEY, FREE))} أسئلة يومياً، و${formatCount(secondaryCapOf(counter, FREE))} سؤالاً شهرياً.`;
}

function mcpLine(catalog: PlanCatalog, plan: typeof FREE | typeof PRO): string {
  const inbound = limitOf(catalog, 'mcp_inbound_apps', plan);
  const outbound = limitOf(catalog, 'mcp_outbound_apps', plan);
  return `${formatCount(inbound)} تطبيق MCP وارد و${formatCount(outbound)} تطبيق صادر.`;
}

/**
 * The public pricing page. Every plan number comes from the plan catalog
 * (`plan_settings`, `plan_limits`, `usage_limits`); the two bounds that are not
 * per plan — five app calls in one turn and a sixty-second voice note — come
 * from the same shared contracts the executor and the recorder read, so the
 * page cannot promise an allowance the product does not enforce (ADR-0093).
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
              <PlanPoint>
                {formatCount(CHAT_APP_CALLS_PER_TURN)} استدعاءات تطبيقات في السؤال الواحد.
              </PlanPoint>
              <PlanPoint>
                رسالة صوتية حتى {formatCount(CHAT_VOICE_NOTE_MAX_MS / 1_000)} ثانية.
              </PlanPoint>
              <PlanPoint>
                {formatCount(itemCapOf(catalog, FREE))} عناصر كحد أقصى من كل خدمة.
              </PlanPoint>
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
                حزمة {formatCount(150)} دوراً إضافياً بـ {planPriceLabel(500, settings.currency)}،
                قابلة للتكرار ولا تنتهي.
              </PlanPoint>
              <PlanPoint>
                {formatCount(CHAT_APP_CALLS_PER_TURN)} استدعاءات تطبيقات في السؤال الواحد.
              </PlanPoint>
              <PlanPoint>
                رسالة صوتية حتى {formatCount(CHAT_VOICE_NOTE_MAX_MS / 1_000)} ثانية.
              </PlanPoint>
              <PlanPoint>حتَّى {formatCount(itemCapOf(catalog, PRO))} عنصر من كل خدمة.</PlanPoint>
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
