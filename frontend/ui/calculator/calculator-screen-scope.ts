import type { ScreenScope } from '@/frontend/state/screen-scopes';
import type { CalculatorState, CalculatorView } from '@/frontend/state/calculator/use-calculator';

/**
 * What `/calculator` registers while the display is on screen (ADR-0181).
 *
 * The expression and the live result are the page's whole state, and they are
 * the member's own calculation rather than a secret — the contract's
 * `calculator` allowlist is what lets exactly those two fields through. The
 * mode is the chip the member chose, so "which mode is this?" is answered by
 * the snapshot instead of a question back.
 */
export function calculatorScreenScope(
  state: Pick<CalculatorState, 'expression' | 'scientific'>,
  view: Pick<CalculatorView, 'result'>
): ScreenScope {
  const fields = [
    ...(state.expression.trim() === '' ? [] : [{ name: 'expression', value: state.expression }]),
    ...(view.result === null || view.result === '' ? [] : [{ name: 'result', value: view.result }]),
  ];

  return {
    id: 'calculator.page',
    kind: 'screen',
    tab: state.scientific ? 'scientific' : 'standard',
    fields,
  };
}
