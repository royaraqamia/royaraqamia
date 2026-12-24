'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

import { toLatinDigits } from '@/shared/contracts/text';
import { normalizeExpressionInput } from '@/frontend/ui/calculator/engine';
import { TabChips } from '@/frontend/ui/primitives/tab-chips';
import {
  useCalculator,
  type CalculatorHistoryEntry,
} from '@/frontend/state/calculator/use-calculator';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { useScreenScope } from '@/frontend/state/use-screen-scope';

import { CALCULATOR_COPY } from './calculator-copy';
import { calculatorScreenScope } from './calculator-screen-scope';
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
    toggleScientific,
    replaceExpression,
  } = calculator;
  useScreenScope(calculatorScreenScope(state, view));

  const baseId = useId();
  const modeId = state.scientific ? 'scientific' : 'standard';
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

  const handleSelectMode = useCallback(
    (id: string) => {
      resetCopyState();
      const next = id === 'scientific';
      if (next !== state.scientific) toggleScientific();
    },
    [resetCopyState, state.scientific, toggleScientific]
  );

  const handleReuseHistory = useCallback(
    (entry: CalculatorHistoryEntry) => {
      resetCopyState();
      reuseHistory(entry);
    },
    [reuseHistory, resetCopyState]
  );

  const handleClearHistory = useCallback(() => {
    resetCopyState();
    clearHistory();
  }, [clearHistory, resetCopyState]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const editable = tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable === true;
      if (editable) return;
      // Let a focused link, button or other control keep its own activation.
      const interactive = target?.closest?.(
        'a[href], button, summary, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"]'
      );
      if (interactive && (event.key === 'Enter' || event.key === ' ')) return;

      const key = toLatinDigits(event.key);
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
    <div data-visual="calculator" className="mx-auto flex w-full max-w-4xl flex-col gap-8">
      <header
        data-visual="calculator-title"
        className="flex flex-col items-center gap-3 text-center"
      >
        <SectionTitle as="h1" size="display">
          <SectionTitleHighlight>{CALCULATOR_COPY.pageTitle}</SectionTitleHighlight>
        </SectionTitle>
      </header>

      <div className="flex flex-col gap-6">
        <TabChips
          label={CALCULATOR_COPY.modeLabel}
          dataVisual="calculator-tabs"
          items={[
            { id: 'standard', label: CALCULATOR_COPY.standard },
            { id: 'scientific', label: CALCULATOR_COPY.scientific },
          ]}
          activeId={modeId}
          onSelect={handleSelectMode}
          idPrefix={baseId}
          panelId={`${baseId}-panel`}
          className="mx-auto w-fit max-w-full"
        />

        <div
          role="tabpanel"
          id={`${baseId}-panel`}
          aria-labelledby={`${baseId}-tab-${modeId}`}
          className="grid items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]"
        >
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
            onReuse={handleReuseHistory}
            onClear={handleClearHistory}
          />
        </div>
      </div>
    </div>
  );
}
