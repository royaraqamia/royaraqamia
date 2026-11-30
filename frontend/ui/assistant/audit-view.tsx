'use client';

import { useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { getAgentActionAudit } from '@/frontend/api/agent-action-audit';
import { formatHijriDate } from '@/frontend/shared/format';
import { useGatedRead } from '@/frontend/state/use-gated-read';
import { useSession } from '@/frontend/state/session-provider';
import {
  AGENT_AUDIT_CAUSE_COPY,
  AGENT_AUDIT_OUTCOME_COPY,
  AGENT_AUDIT_PRODUCT_COPY,
  AGENT_AUDIT_OUTCOMES,
  AGENT_AUDIT_PRODUCTS,
  type AgentAuditOutcomeFilter,
  type AgentAuditProductFilter,
} from '@/shared/contracts/agent-action-audit';

/**
 * The audit trail on the assistant's home (ADR-0180 consequences, #1439).
 *
 * The server sends the sentence, the cause, the answer and the app's current
 * name; this view only lays them out. It cannot widen the read — the page is
 * gated on the session and every page comes from one bounded account route.
 *
 * The page is a document surface (ADR-0234): the app opens it rather than
 * drawing a second list, so its few strings live beside the view. The data and
 * the cause/outcome copy are the shared contract either way.
 */
const AUDIT_COPY = {
  title: 'سجل الإجراءات',
  body: 'ما اقترحته المساعدة أو نفّذته، ولماذا، وماذا أجابت.',
  loading: 'جاري تحميل سجل الإجراءات...',
  failed: 'تعذّر تحميل سجل الإجراءات.',
  retry: 'إعادة المحاولة',
  empty: 'لا توجد إجراءات بعد.',
  filteredEmpty: 'لا توجد إجراءات بهذا الاختيار.',
  productFilter: 'المنتج',
  outcomeFilter: 'النتيجة',
  loadMore: 'تحميل المزيد',
  appGone: 'التطبيق لم يعد متصلاً',
} as const;

const PRODUCT_CHIPS = AGENT_AUDIT_PRODUCTS.map((id) => ({
  id,
  label: AGENT_AUDIT_PRODUCT_COPY[id] ?? id,
}));

const OUTCOME_CHIPS = [
  { id: 'all', label: AGENT_AUDIT_PRODUCT_COPY.all ?? 'الكل' },
  ...AGENT_AUDIT_OUTCOMES.filter((status) => status !== 'all').map((status) => ({
    id: status,
    label: AGENT_AUDIT_OUTCOME_COPY[status] ?? status,
  })),
];

type AuditPage = {
  rows: import('@/shared/contracts/agent-action-audit').AgentActionAuditRow[];
  nextCursor: string | null;
};

function ChipRow({
  label,
  items,
  activeId,
  onSelect,
}: {
  label: string;
  items: readonly { id: string; label: string }[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === activeId}
          onClick={() => onSelect(item.id)}
          className={`inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 text-xs font-bold transition-safe focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
            item.id === activeId
              ? 'border-transparent bg-foreground text-background'
              : 'border-border/60 bg-transparent text-muted-foreground hover:border-foreground/25 hover:text-foreground'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function AssistantAuditView() {
  const { user, isLoading: sessionLoading } = useSession();
  const [product, setProduct] = useState<AgentAuditProductFilter>('all');
  const [outcome, setOutcome] = useState<AgentAuditOutcomeFilter>('all');
  const [loadingMore, setLoadingMore] = useState(false);

  const read = useCallback(() => getAgentActionAudit({ product, outcome }), [product, outcome]);
  const { status, data, error, isBusy, reload, setData } = useGatedRead<AuditPage>({
    user,
    isSessionLoading: sessionLoading,
    read,
    fallbackError: AUDIT_COPY.failed,
  });

  const loadMore = async () => {
    if (!data?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await getAgentActionAudit({ product, outcome, before: data.nextCursor });
      setData((current) => ({
        rows: [...(current?.rows ?? []), ...page.rows],
        nextCursor: page.nextCursor,
      }));
    } catch {
      // The page already drawn stays; the member can retry by changing a filter.
    } finally {
      setLoadingMore(false);
    }
  };

  if (sessionLoading || !user) return null;

  const rows = data?.rows ?? [];
  const empty = status === 'ready' && rows.length === 0;

  return (
    <section aria-labelledby="assistant-audit-title" className="space-y-3">
      <div className="space-y-1">
        <h2 id="assistant-audit-title" className="font-bold text-foreground">
          {AUDIT_COPY.title}
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{AUDIT_COPY.body}</p>
      </div>

      <div className="space-y-2">
        <ChipRow
          label={AUDIT_COPY.productFilter}
          items={PRODUCT_CHIPS}
          activeId={product}
          onSelect={(id) => setProduct(id as AgentAuditProductFilter)}
        />
        <ChipRow
          label={AUDIT_COPY.outcomeFilter}
          items={OUTCOME_CHIPS}
          activeId={outcome}
          onSelect={(id) => setOutcome(id as AgentAuditOutcomeFilter)}
        />
      </div>

      {status === 'error' ? (
        <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-center">
          <p role="alert" className="text-sm font-bold text-destructive">
            {error ?? AUDIT_COPY.failed}
          </p>
          <button
            type="button"
            onClick={() => void reload()}
            className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            {AUDIT_COPY.retry}
          </button>
        </div>
      ) : isBusy ? (
        <div
          aria-busy="true"
          aria-label={AUDIT_COPY.loading}
          className="flex items-center justify-center gap-2 rounded-2xl border border-border/40 bg-muted/40 py-6 text-sm text-muted-foreground"
        >
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          <span>{AUDIT_COPY.loading}</span>
        </div>
      ) : empty ? (
        <p
          data-visual="assistant-audit-empty"
          role="status"
          className="rounded-2xl border border-border/50 bg-card/60 px-4 py-6 text-center text-sm text-muted-foreground"
        >
          {product === 'all' && outcome === 'all' ? AUDIT_COPY.empty : AUDIT_COPY.filteredEmpty}
        </p>
      ) : (
        <ul data-visual="assistant-audit-list" className="space-y-2.5">
          {rows.map((row) => (
            <li
              key={row.id}
              data-visual="assistant-audit-row"
              className="space-y-1.5 rounded-2xl border border-border/50 bg-card/60 px-4 py-3.5"
            >
              <p className="text-sm font-bold text-foreground">{row.sentence}</p>
              <p className="text-xs text-muted-foreground">
                {AGENT_AUDIT_CAUSE_COPY[row.cause]}
                <span aria-hidden="true"> · </span>
                {AGENT_AUDIT_OUTCOME_COPY[row.outcome]}
                <span aria-hidden="true"> · </span>
                {AGENT_AUDIT_PRODUCT_COPY[row.product] ?? row.product}
                <span aria-hidden="true"> · </span>
                {formatHijriDate(row.createdAt)}
              </p>
              {row.appName || row.appGone ? (
                <p className="text-xs text-muted-foreground">{row.appName ?? AUDIT_COPY.appGone}</p>
              ) : null}
              {row.answer ? <p className="text-xs text-foreground">{row.answer}</p> : null}
            </li>
          ))}
          {data?.nextCursor ? (
            <li className="pt-1 text-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
              >
                {loadingMore ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : null}
                {AUDIT_COPY.loadMore}
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
