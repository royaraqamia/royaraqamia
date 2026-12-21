'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { cn } from '@/frontend/shared/cn';
import { normalizeExpressionInput } from '@/frontend/ui/calculator/engine';
import { useCalculator } from '@/frontend/state/calculator/use-calculator';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';

import { CALCULATOR_COPY } from './calculator-copy';
import { CalculatorDisplay } from './calculator-display';
import { CalculatorHistory } from './calculator-history';
import { CalculatorKeypad } from './calculator-keypad';

/**
 * The calculator face. State and persistence live in `useCalculator`; this
 * component wires the display, the keypad, the history panel and the one
 * keyboard listener.
 */
export function CalculatorPageClient() {
  const calculator = useCalculator();
  const {
    state,
    view,
    digit,
    dot,
    operator,
    func,
    powerTwo,
    factorial,
    percent,
    constant,
    parenthesis,
    backspace,
    clear,
    toggleSign,
    equals,
    memory,
    reuseHistory,
    clearHistory,
    toggleAngle,
    toggleSecond,
    replaceExpression,
  } = calculator;

  const inputRef = useRef<HTMLInputElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const resetCopyState = useCallback(() => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    setCopyState('idle');
  }, []);

  const handleExpressionChange = useCallback(
    (raw: string) => {
      resetCopyState();
      replaceExpression(normalizeExpressionInput(raw));
    },
    [replaceExpression, resetCopyState]
  );

  const handleCopy = useCallback(() => {
    if (!view.result) return;
    const text = view.result.replaceAll(',', '');
    const show = (next: 'copied' | 'failed') => {
      setCopyState(next);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopyState('idle'), 1600);
    };
    try {
      if (!navigator.clipboard?.writeText) {
        show('failed');
        return;
      }
      void navigator.clipboard
        .writeText(text)
        .then(() => show('copied'))
        .catch(() => show('failed'));
    } catch {
      show('failed');
    }
  }, [view.result]);

  const runDigit = useCallback(
    (value: string) => {
      resetCopyState();
      digit(value);
    },
    [digit, resetCopyState]
  );
  const runDot = useCallback(() => {
    resetCopyState();
    dot();
  }, [dot, resetCopyState]);
  const runOperator = useCallback(
    (value: Parameters<typeof operator>[0]) => {
      resetCopyState();
      operator(value);
    },
    [operator, resetCopyState]
  );
  const runFunction = useCallback(
    (token: string) => {
      resetCopyState();
      func(token);
    },
    [func, resetCopyState]
  );
  const runPowerTwo = useCallback(() => {
    resetCopyState();
    powerTwo();
  }, [powerTwo, resetCopyState]);
  const runFactorial = useCallback(() => {
    resetCopyState();
    factorial();
  }, [factorial, resetCopyState]);
  const runPercent = useCallback(() => {
    resetCopyState();
    percent();
  }, [percent, resetCopyState]);
  const runConstant = useCallback(
    (symbol: 'π' | 'e' | 'Ans') => {
      resetCopyState();
      constant(symbol);
    },
    [constant, resetCopyState]
  );
  const runParenthesis = useCallback(
    (paren: '(' | ')') => {
      resetCopyState();
      parenthesis(paren);
    },
    [parenthesis, resetCopyState]
  );
  const runClear = useCallback(() => {
    resetCopyState();
    clear();
  }, [clear, resetCopyState]);
  const runBackspace = useCallback(() => {
    resetCopyState();
    backspace();
  }, [backspace, resetCopyState]);
  const runToggleSign = useCallback(() => {
    resetCopyState();
    toggleSign();
  }, [toggleSign, resetCopyState]);
  const runEquals = useCallback(() => {
    resetCopyState();
    equals();
  }, [equals, resetCopyState]);
  const runMemory = useCallback(
    (operation: Parameters<typeof memory>[0]) => {
      resetCopyState();
      memory(operation);
    },
    [memory, resetCopyState]
  );

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter' || event.key === '=') {
        event.preventDefault();
        runEquals();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        runClear();
        return;
      }
      if (
        event.key === 'Backspace' &&
        event.currentTarget.selectionStart === event.currentTarget.value.length &&
        event.currentTarget.selectionEnd === event.currentTarget.value.length
      ) {
        event.preventDefault();
        runBackspace();
      }
    },
    [runBackspace, runClear, runEquals]
  );

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const editable = tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable === true;
      if (editable) return;
      // Let a focused button keep its own Enter/Space activation.
      if (tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return;

      const key = event.key;
      let handled = true;

      if (key >= '0' && key <= '9' && key.length === 1) runDigit(key);
      else if (key === '.') runDot();
      else if (key === '+' || key === '-') runOperator(key === '+' ? '+' : '−');
      else if (key === '*' || key === 'x' || key === 'X' || key === '×') runOperator('×');
      else if (key === '/' || key === '÷') runOperator('÷');
      else if (key === '^') runOperator('^');
      else if (key === '%') runPercent();
      else if (key === '!') runFactorial();
      else if (key === '(' || key === ')') runParenthesis(key);
      else if (key === 'Enter' || key === '=') runEquals();
      else if (key === 'Backspace') runBackspace();
      else if (key === 'Escape' || key === 'Delete') runClear();
      else handled = false;

      if (handled) event.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    runBackspace,
    runClear,
    runDigit,
    runDot,
    runEquals,
    runFactorial,
    runOperator,
    runParenthesis,
    runPercent,
  ]);

  return (
    <div data-visual="calculator" className="mx-auto w-full max-w-4xl">
      <header className="mb-7 text-center">
        <SectionTitle as="h1" dataVisual="calculator-title">
          <SectionTitleHighlight>{CALCULATOR_COPY.pageTitle}</SectionTitleHighlight>
        </SectionTitle>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <section
          aria-label={CALCULATOR_COPY.displayLabel}
          className="mx-auto w-full max-w-md rounded-3xl border border-border/60 bg-card/45 p-3 sm:p-4 lg:mx-0 lg:max-w-none"
        >
          <CalculatorDisplay
            state={state}
            view={view}
            copied={copyState === 'copied'}
            copyFailed={copyState === 'failed'}
            inputRef={inputRef}
            onExpressionChange={handleExpressionChange}
            onInputKeyDown={handleInputKeyDown}
            onCopy={handleCopy}
          />

          <div className="my-3 flex justify-center">
            <div
              role="group"
              aria-label={CALCULATOR_COPY.modeLabel}
              className="inline-flex rounded-xl border border-border/60 bg-muted/40 p-1"
            >
              {(
                [
                  { scientific: false, label: CALCULATOR_COPY.standard },
                  { scientific: true, label: CALCULATOR_COPY.scientific },
                ] as const
              ).map((option) => {
                const active = state.scientific === option.scientific;
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      resetCopyState();
                      if (!active) calculator.toggleScientific();
                    }}
                    className={cn(
                      'min-h-9 min-w-24 rounded-lg px-4 text-sm font-bold transition-safe duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                      active
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <CalculatorKeypad
            scientific={state.scientific}
            second={state.second}
            angle={state.angle}
            hasMemory={state.memory !== null}
            onDigit={runDigit}
            onDot={runDot}
            onOperator={runOperator}
            onFunction={runFunction}
            onPowerTwo={runPowerTwo}
            onFactorial={runFactorial}
            onPercent={runPercent}
            onConstant={runConstant}
            onParenthesis={runParenthesis}
            onClear={runClear}
            onBackspace={runBackspace}
            onToggleSign={runToggleSign}
            onEquals={runEquals}
            onMemory={runMemory}
            onToggleSecond={toggleSecond}
            onToggleAngle={toggleAngle}
          />
        </section>

        <CalculatorHistory
          entries={state.history}
          onReuse={(entry) => {
            resetCopyState();
            reuseHistory(entry);
          }}
          onClear={() => {
            resetCopyState();
            clearHistory();
          }}
        />
      </div>
    </div>
  );
}
