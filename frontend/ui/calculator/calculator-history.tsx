'use client';

import { memo } from 'react';
import { Trash2 } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import type { CalculatorHistoryEntry } from '@/frontend/state/calculator/use-calculator';

import { CALCULATOR_COPY } from './calculator-copy';

interface CalculatorHistoryProps {
  entries: readonly CalculatorHistoryEntry[];
  onReuse: (entry: CalculatorHistoryEntry) => void;
  onClear: () => void;
}

/**
 * The device's calculation tape. A row re-opens its expression in the editor;
 * it is a plain button so the keyboard and a screen reader reach it like any
 * other control. The list is bounded to one hundred rows by the store.
 */
export const CalculatorHistory = memo(function CalculatorHistory({
  entries,
  onReuse,
  onClear,
}: CalculatorHistoryProps) {
  return (
    <aside
      aria-label={CALCULATOR_COPY.historyTitle}
      className="flex flex-col overflow-hidden rounded-3xl border border-border/60 bg-card/60"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/50 px-4 py-3">
        <h2 className="text-base font-extrabold tracking-tight text-foreground">
          {CALCULATOR_COPY.historyTitle}
        </h2>
        <button
          type="button"
          onClick={onClear}
          disabled={entries.length === 0}
          aria-label={CALCULATOR_COPY.clearHistory}
          title={CALCULATOR_COPY.clearHistory}
          className="inline-flex size-11 items-center justify-center rounded-xl border border-border/50 bg-background/60 text-muted-foreground transition-safe duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:pointer-events-none disabled:opacity-35"
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-6 py-6 text-center text-sm text-muted-foreground">
          {CALCULATOR_COPY.historyEmpty}
        </p>
      ) : (
        <>
          <ul className="max-h-[26rem] flex-1 divide-y divide-border/40 overflow-y-auto overscroll-contain">
            {entries.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => onReuse(entry)}
                  aria-label={`${CALCULATOR_COPY.historyReuse}: ${entry.expression} = ${entry.result}`}
                  className={cn(
                    'flex w-full flex-col items-end gap-0.5 px-4 py-3 text-end transition-safe duration-150',
                    'hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50'
                  )}
                >
                  <span
                    dir="ltr"
                    className="max-w-full truncate font-sans text-sm text-muted-foreground tabular-nums"
                  >
                    {entry.expression}
                  </span>
                  <span
                    dir="ltr"
                    className="max-w-full truncate font-digits text-2xl font-bold text-foreground tabular-nums"
                  >
                    {entry.result}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="border-t border-border/40 px-4 py-2.5 text-center text-[11px] text-muted-foreground">
            {CALCULATOR_COPY.historyHint}
          </p>
        </>
      )}
    </aside>
  );
});
