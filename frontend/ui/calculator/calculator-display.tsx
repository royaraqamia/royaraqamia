'use client';

import type { KeyboardEvent, RefObject } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import type { CalculatorState, CalculatorView } from '@/frontend/state/calculator/use-calculator';

import { CALCULATOR_COPY } from './calculator-copy';

interface CalculatorDisplayProps {
  state: CalculatorState;
  view: CalculatorView;
  copied: boolean;
  copyFailed: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onExpressionChange: (value: string) => void;
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onCopy: () => void;
}

/**
 * The two-line display: editable expression above, big read-only result (or the
 * one error sentence) below. The input is a real field for caret editing,
 * paste and desktop typing, with `inputMode="none"` so a phone does not raise a
 * second keyboard over the keypad.
 */
export function CalculatorDisplay({
  state,
  view,
  copied,
  copyFailed,
  inputRef,
  onExpressionChange,
  onInputKeyDown,
  onCopy,
}: CalculatorDisplayProps) {
  const resultText = view.error ? CALCULATOR_COPY.errors[view.error] : (view.result ?? '0');
  const hasError = Boolean(view.error);

  return (
    <div
      dir="ltr"
      className="rounded-3xl border border-border/60 bg-card/80 p-4 transition-colors duration-200"
    >
      <div className="mb-2 flex min-h-9 items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {state.memory !== null && (
            <span
              aria-label={CALCULATOR_COPY.memoryPresent}
              title={CALCULATOR_COPY.memoryPresent}
              className="inline-flex h-7 min-w-7 items-center justify-center rounded-lg bg-primary/12 px-1.5 text-xs font-bold text-primary"
            >
              M
            </span>
          )}
          {state.scientific && (
            <span className="inline-flex h-7 items-center rounded-lg bg-muted/60 px-2 text-[11px] font-bold tracking-wide text-muted-foreground">
              {state.angle === 'deg' ? 'DEG' : 'RAD'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {(copied || copyFailed) && (
            <span
              role="status"
              aria-live="polite"
              className={cn(
                'text-[11px] font-semibold',
                copyFailed ? 'text-destructive' : 'text-success'
              )}
            >
              {copyFailed ? CALCULATOR_COPY.copyFailed : CALCULATOR_COPY.copied}
            </span>
          )}
          <button
            type="button"
            onClick={onCopy}
            disabled={!view.canCopy}
            aria-label={CALCULATOR_COPY.copyResult}
            title={CALCULATOR_COPY.copyResult}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-background/60 text-muted-foreground transition-safe duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:pointer-events-none disabled:opacity-35"
          >
            {copied ? (
              <Check className="size-4" aria-hidden="true" />
            ) : (
              <Copy className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <label className="sr-only" htmlFor="calculator-expression">
        {CALCULATOR_COPY.expressionLabel}
      </label>
      <input
        id="calculator-expression"
        ref={inputRef}
        type="text"
        value={state.expression}
        onChange={(event) => onExpressionChange(event.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder={CALCULATOR_COPY.expressionPlaceholder}
        dir="ltr"
        inputMode="none"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label={CALCULATOR_COPY.expressionLabel}
        aria-invalid={hasError || undefined}
        className={cn(
          'w-full rounded-lg bg-transparent py-1 text-end font-sans text-2xl font-semibold tabular-nums tracking-tight caret-primary outline-none placeholder:text-placeholder/60 sm:text-3xl',
          state.phase === 'evaluated' ? 'text-muted-foreground' : 'text-foreground'
        )}
      />

      <output
        aria-live="polite"
        aria-atomic="true"
        aria-label={CALCULATOR_COPY.resultLabel}
        className={cn(
          'mt-1 block min-h-14 break-all text-end tabular-nums',
          hasError
            ? 'font-sans text-lg font-bold leading-14 text-destructive sm:text-xl'
            : 'font-digits text-4xl font-bold leading-tight text-foreground transition-colors duration-150 sm:text-5xl'
        )}
      >
        {resultText}
      </output>
    </div>
  );
}
