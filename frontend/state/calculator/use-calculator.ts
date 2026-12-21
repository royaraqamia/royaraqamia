'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import {
  add,
  deserializeRational,
  evaluateExpression,
  formatPlain,
  formatValue,
  MAX_EXPRESSION_LENGTH,
  neg,
  serializeRational,
  sub,
  type AngleUnit,
  type CalcErrorCode,
  type Rational,
} from '@/frontend/ui/calculator/engine';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/** How many finished calculations the device keeps. */
export const MAX_HISTORY = 100;

export interface CalculatorHistoryEntry {
  readonly id: string;
  /** The expression that was evaluated, with `Ans` resolved so it can replay. */
  readonly expression: string;
  /** The grouped result as it was painted. */
  readonly result: string;
  /** Epoch ms, used only for the list key order. */
  readonly at: number;
}

export interface CalculatorState {
  /** The editable expression in display symbols (`× ÷ − √ π`). */
  readonly expression: string;
  /** `evaluated` means `answer` is painted and the next digit starts fresh. */
  readonly phase: 'editing' | 'evaluated';
  /** The last `=` result, also what `Ans` reads. */
  readonly answer: Rational | null;
  readonly history: readonly CalculatorHistoryEntry[];
  readonly memory: Rational | null;
  readonly angle: AngleUnit;
  readonly scientific: boolean;
  /** The `2nd` toggle: sin/cos/tan become asin/acos/atan. */
  readonly second: boolean;
}

export type CalculatorOperator = '+' | '−' | '×' | '÷' | '^';

export const EMPTY_CALCULATOR_STATE: CalculatorState = {
  expression: '',
  phase: 'editing',
  answer: null,
  history: [],
  memory: null,
  angle: 'deg',
  scientific: false,
  second: false,
};

let historySequence = 0;

function nextHistoryId(): string {
  historySequence += 1;
  return `${Date.now().toString(36)}-${historySequence.toString(36)}`;
}

function updateExpression(state: CalculatorState, expression: string): CalculatorState {
  if (expression.length > MAX_EXPRESSION_LENGTH) return state;
  return { ...state, expression, phase: 'editing' };
}

/** True when the trailing character ends a complete operand and a new one multiplies it. */
function endsInOperand(expression: string): boolean {
  return /[0-9.)πe!%]$/.test(expression) || expression.endsWith('Ans');
}

/** Index where the trailing primary operand starts, or -1 when there is none. */
export function trailingOperandStart(expression: string): number {
  let end = expression.length - 1;
  if (end < 0) return -1;

  while (end >= 0 && (expression[end] === '!' || expression[end] === '%')) end -= 1;
  if (end < 0) return -1;

  const tail = expression.slice(0, end + 1);

  if (expression[end] === ')') {
    let depth = 0;
    let index = end;
    for (; index >= 0; index -= 1) {
      if (expression[index] === ')') depth += 1;
      else if (expression[index] === '(') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) return -1;
    // Include a directly attached function name (`sin(`, `√(`, `ln(`).
    let nameStart = index;
    while (nameStart > 0 && /[a-zA-Z√]/.test(expression[nameStart - 1]!)) nameStart -= 1;
    return nameStart;
  }

  if (tail.endsWith('Ans')) return end - 2;

  const numeric = /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+−-]\d+)?$/i.exec(tail);
  if (numeric) return numeric.index;

  if (expression[end] === 'π' || expression[end] === 'e') return end;
  return -1;
}

function trailingNumber(expression: string): string | null {
  const match = /(?:\d+(?:\.\d*)?|\.\d+)$/.exec(expression);
  return match ? match[0] : null;
}

export function pressDigit(state: CalculatorState, digit: string): CalculatorState {
  const base = state.phase === 'evaluated' ? '' : state.expression;
  const number = trailingNumber(base);

  if (number !== null) {
    // A lone leading zero is replaced rather than concatenated (`05` → `5`);
    // a second zero is a no-op rather than `00`.
    if (number === '0') {
      if (digit === '0') return state;
      return updateExpression(state, `${base.slice(0, -1)}${digit}`);
    }
    return updateExpression(state, `${base}${digit}`);
  }

  if (base === '' || /[+−×÷^(]$/.test(base)) {
    return updateExpression(state, `${base}${digit}`);
  }

  return updateExpression(state, `${base}×${digit}`);
}

export function pressDot(state: CalculatorState): CalculatorState {
  const base = state.phase === 'evaluated' ? '' : state.expression;
  const number = trailingNumber(base);
  if (number !== null) {
    if (number.includes('.')) return state;
    return updateExpression(state, `${base}.`);
  }
  if (base === '' || /[+−×÷^(]$/.test(base)) {
    return updateExpression(state, `${base}0.`);
  }
  return updateExpression(state, `${base}×0.`);
}

export function pressOperator(
  state: CalculatorState,
  operator: CalculatorOperator
): CalculatorState {
  if (state.phase === 'evaluated') {
    if (state.answer === null) return state;
    return updateExpression(state, `Ans${operator}`);
  }

  const expression = state.expression;
  if (operator === '^' && expression.endsWith('%')) return state;
  if (expression === '') {
    // A leading minus is the start of a negative number; other operators need an operand.
    return operator === '−' ? updateExpression(state, '−') : state;
  }

  // A lone minus is the start of a negative operand; another operator waits
  // until the operand exists rather than replacing it with a leading × or ÷.
  if (expression === '−') return state;

  const unaryAfterOperator = /[×÷^]−$/.test(expression);
  if (unaryAfterOperator) {
    if (operator === '−') return state;
    const stripped = expression.slice(0, -2);
    return updateExpression(state, `${stripped}${operator}`);
  }

  const trailingOperator = /[+−×÷^]$/.exec(expression);
  if (trailingOperator) {
    const existing = trailingOperator[0];
    if (operator === '−' && /[×÷^]/.test(existing)) {
      return updateExpression(state, `${expression}−`);
    }
    return updateExpression(state, `${expression.slice(0, -1)}${operator}`);
  }

  if (expression.endsWith('(')) {
    return operator === '−' ? updateExpression(state, `${expression}−`) : state;
  }

  if (endsInOperand(expression)) {
    return updateExpression(state, `${expression}${operator}`);
  }

  return state;
}

/**
 * A function key wraps the operand it follows (`30` → `sin(30)`), the way the
 * big-brand phone calculators behave, and leaves an open call when there is
 * nothing complete to wrap yet.
 */
export function pressFunction(state: CalculatorState, token: string): CalculatorState {
  if (state.phase === 'evaluated') {
    if (state.answer === null) return updateExpression(state, token);
    return updateExpression(state, `${token}Ans)`);
  }

  const expression = state.expression;
  const start = trailingOperandStart(expression);
  if (start >= 0) {
    const prefix = expression.slice(0, start);
    const operand = expression.slice(start);
    const multiplied =
      prefix === '' ? '' : `${prefix}${endsInOperand(prefix) && !prefix.endsWith('−') ? '×' : ''}`;
    return updateExpression(state, `${multiplied}${token}${operand})`);
  }

  if (expression === '' || /[+−×÷^(]$/.test(expression)) {
    return updateExpression(state, `${expression}${token}`);
  }

  return updateExpression(state, `${expression}×${token}`);
}

export function pressPowerTwo(state: CalculatorState): CalculatorState {
  if (state.phase === 'evaluated') {
    return state.answer === null ? state : updateExpression(state, 'Ans^2');
  }
  if (state.expression.endsWith('%') || trailingOperandStart(state.expression) < 0) {
    return state;
  }
  return updateExpression(state, `${state.expression}^2`);
}

export function pressFactorial(state: CalculatorState): CalculatorState {
  if (state.phase === 'evaluated') {
    return state.answer === null ? state : updateExpression(state, 'Ans!');
  }
  if (state.expression.endsWith('%') || trailingOperandStart(state.expression) < 0) {
    return state;
  }
  return updateExpression(state, `${state.expression}!`);
}

export function pressPercent(state: CalculatorState): CalculatorState {
  if (state.phase === 'evaluated') {
    return state.answer === null ? state : updateExpression(state, 'Ans%');
  }
  if (trailingOperandStart(state.expression) < 0) return state;
  return updateExpression(state, `${state.expression}%`);
}

export function pressConstant(state: CalculatorState, symbol: 'π' | 'e' | 'Ans'): CalculatorState {
  const base = state.phase === 'evaluated' ? '' : state.expression;
  if (base === '') return updateExpression(state, symbol);
  if (endsInOperand(base)) return updateExpression(state, `${base}×${symbol}`);
  return updateExpression(state, `${base}${symbol}`);
}

export function pressParenthesis(state: CalculatorState, paren: '(' | ')'): CalculatorState {
  if (paren === '(') {
    const base = state.phase === 'evaluated' ? '' : state.expression;
    if (base === '') return updateExpression(state, '(');
    if (endsInOperand(base)) return updateExpression(state, `${base}×(`);
    if (/[+−×÷^(]$/.test(base)) return updateExpression(state, `${base}(`);
    return state;
  }

  if (state.phase === 'evaluated') return state;
  const expression = state.expression;
  let depth = 0;
  for (const char of expression) {
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
  }
  if (depth <= 0 || trailingOperandStart(expression) < 0) return state;
  return updateExpression(state, `${expression})`);
}

export function pressBackspace(state: CalculatorState): CalculatorState {
  if (state.phase === 'evaluated') {
    return updateExpression(state, '');
  }
  const expression = state.expression;
  if (expression === '') return state;

  const tokens = [
    'asin(',
    'acos(',
    'atan(',
    'sqrt(',
    'sin(',
    'cos(',
    'tan(',
    'log(',
    'ln(',
    '√(',
    'Ans',
  ];
  for (const token of tokens) {
    if (expression.endsWith(token)) {
      return updateExpression(state, expression.slice(0, -token.length));
    }
  }
  return updateExpression(state, expression.slice(0, -1));
}

export function pressClear(state: CalculatorState): CalculatorState {
  if (state.expression === '' && state.phase === 'editing') return state;
  return { ...state, expression: '', phase: 'editing' };
}

export function toggleSign(state: CalculatorState): CalculatorState {
  if (state.phase === 'evaluated') {
    return state.answer === null ? state : updateExpression(state, '−Ans');
  }

  const expression = state.expression;
  if (expression === '') return updateExpression(state, '−');
  if (expression === '−') return updateExpression(state, '');

  const start = trailingOperandStart(expression);
  if (start < 0) return state;

  const prefix = expression.slice(0, start);
  const operand = expression.slice(start);

  if (prefix.endsWith('−')) {
    return updateExpression(state, `${prefix.slice(0, -1)}${operand}`);
  }
  return updateExpression(state, `${prefix}−${operand}`);
}

/**
 * Replaces `Ans` so a history row can be re-opened and evaluated on its own
 * after a reload. The replacement is the exact fraction in parentheses, not a
 * rounded decimal: `(1/3)×3` must replay as 1, while `0.333333333333×3` would
 * not. A rational too long to read falls back to the rounded plain form, and an
 * expression that cannot be resolved inside the editor's limit returns `null`
 * rather than storing a row that can never be re-opened.
 */
function resolveAnswerForHistory(expression: string, answer: Rational | null): string | null {
  if (!expression.includes('Ans') || answer === null) return expression;
  const exact = `(${answer.n.toString()}/${answer.d.toString()})`;
  const rounded = `(${formatPlain(answer)})`;
  const candidates = exact.length <= 120 ? [exact, rounded] : [rounded];
  for (const token of candidates) {
    const resolved = expression.replaceAll('Ans', token);
    if (resolved.length <= MAX_EXPRESSION_LENGTH) return resolved;
  }
  return null;
}

export function pressEquals(state: CalculatorState, now = Date.now()): CalculatorState {
  if (state.phase === 'evaluated') return state;
  const expression = state.expression.trim();
  if (expression === '') return state;

  const evaluation = evaluateExpression(expression, {
    angle: state.angle,
    ans: state.answer,
  });
  if (!evaluation.ok) return state;

  const resolvedExpression = resolveAnswerForHistory(expression, state.answer);
  const entry: CalculatorHistoryEntry | null =
    resolvedExpression === null
      ? null
      : {
          id: nextHistoryId(),
          expression: resolvedExpression,
          result: formatValue(evaluation.value),
          at: now,
        };

  return {
    ...state,
    phase: 'evaluated',
    answer: evaluation.value,
    history: entry ? [entry, ...state.history].slice(0, MAX_HISTORY) : state.history,
  };
}

/** The value the screen currently represents, or `null` when it is not valid. */
function currentValue(state: CalculatorState, angle: AngleUnit): Rational | null {
  if (state.phase === 'evaluated' && state.answer !== null) return state.answer;
  const evaluation = evaluateExpression(state.expression, { angle, ans: state.answer });
  return evaluation.ok ? evaluation.value : null;
}

export type MemoryOperation = 'clear' | 'recall' | 'add' | 'subtract' | 'store';

export function pressMemory(state: CalculatorState, operation: MemoryOperation): CalculatorState {
  if (operation === 'clear') return state.memory === null ? state : { ...state, memory: null };

  if (operation === 'recall') {
    if (state.memory === null) return state;
    const formatted = formatPlain(state.memory);
    let token = formatted.startsWith('-') ? `(−${formatted.slice(1)})` : formatted;
    if (state.phase === 'evaluated') {
      return updateExpression(state, token);
    }
    const base = state.expression;
    if (base !== '' && endsInOperand(base)) token = `×${token}`;
    return updateExpression(state, `${base}${token}`);
  }

  const value = currentValue(state, state.angle);
  if (value === null) return state;

  try {
    if (operation === 'store') return { ...state, memory: value };
    if (operation === 'add') {
      return { ...state, memory: state.memory === null ? value : add(state.memory, value) };
    }
    return {
      ...state,
      memory: state.memory === null ? neg(value) : sub(state.memory, value),
    };
  } catch {
    return state;
  }
}

export function reuseHistoryEntry(
  state: CalculatorState,
  entry: CalculatorHistoryEntry
): CalculatorState {
  return updateExpression(state, entry.expression);
}

export function clearHistory(state: CalculatorState): CalculatorState {
  return state.history.length === 0 ? state : { ...state, history: [] };
}

export function setAngle(state: CalculatorState, angle: AngleUnit): CalculatorState {
  return state.angle === angle ? state : { ...state, angle };
}

export function toggleAngle(state: CalculatorState): CalculatorState {
  return { ...state, angle: state.angle === 'deg' ? 'rad' : 'deg' };
}

export function setScientific(state: CalculatorState, scientific: boolean): CalculatorState {
  return state.scientific === scientific ? state : { ...state, scientific };
}

export function toggleSecond(state: CalculatorState): CalculatorState {
  return { ...state, second: !state.second };
}

/** Replaces the expression with one typed or pasted into the editor. */
export function replaceExpression(state: CalculatorState, expression: string): CalculatorState {
  return updateExpression(state, expression);
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                */
/* -------------------------------------------------------------------------- */

export const CALCULATOR_STORAGE_PREFIX = 'royaraqamia:calculator:v1:';

export interface PersistedCalculatorState {
  readonly history: readonly CalculatorHistoryEntry[];
  readonly memory: Rational | null;
  readonly angle: AngleUnit;
  readonly scientific: boolean;
}

export function calculatorStorageKey(identity: LocalIdentity): string {
  return `${CALCULATOR_STORAGE_PREFIX}${identity}`;
}

function sanitizeHistory(raw: unknown): CalculatorHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: CalculatorHistoryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.expression !== 'string' || typeof record.result !== 'string') continue;
    if (record.expression.length === 0 || record.expression.length > MAX_EXPRESSION_LENGTH)
      continue;
    if (record.result.length === 0 || record.result.length > 80) continue;
    entries.push({
      id: typeof record.id === 'string' && record.id ? record.id : nextHistoryId(),
      expression: record.expression,
      result: record.result,
      at: typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : 0,
    });
    if (entries.length >= MAX_HISTORY) break;
  }
  return entries;
}

export function parsePersistedCalculatorState(raw: string | null): PersistedCalculatorState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1) return null;
    return {
      history: sanitizeHistory(record.history),
      memory: deserializeRational(record.memory),
      angle: record.angle === 'rad' ? 'rad' : 'deg',
      scientific: record.scientific === true,
    };
  } catch {
    return null;
  }
}

export function serializePersistedCalculatorState(
  state: Pick<CalculatorState, 'history' | 'memory' | 'angle' | 'scientific'>
): string {
  return JSON.stringify({
    v: 1,
    history: state.history.slice(0, MAX_HISTORY),
    memory: state.memory ? serializeRational(state.memory) : null,
    angle: state.angle,
    scientific: state.scientific,
  });
}

type CalculatorAction =
  | { type: 'hydrate'; payload: PersistedCalculatorState }
  | { type: 'update'; updater: (state: CalculatorState) => CalculatorState };

function calculatorReducer(state: CalculatorState, action: CalculatorAction): CalculatorState {
  if (action.type === 'hydrate') {
    const { payload } = action;
    return {
      ...state,
      history: payload.history,
      memory: payload.memory,
      angle: payload.angle,
      scientific: payload.scientific,
      expression: '',
      phase: 'editing',
      answer: null,
      second: false,
    };
  }
  return action.updater(state);
}

function readStorage(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage?.getItem(key) ?? null);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage?.setItem(key, value);
  } catch {
    // A full or unavailable storage is not worth failing a calculation over.
  }
}

export interface CalculatorView {
  readonly result: string | null;
  readonly error: CalcErrorCode | null;
  readonly canCopy: boolean;
  readonly hasExpression: boolean;
}

export function deriveCalculatorView(state: CalculatorState): CalculatorView {
  const hasExpression = state.expression.trim() !== '';
  if (state.phase === 'evaluated' && state.answer !== null) {
    return {
      result: formatValue(state.answer),
      error: null,
      canCopy: true,
      hasExpression,
    };
  }
  if (!hasExpression) {
    return { result: null, error: null, canCopy: false, hasExpression: false };
  }
  const evaluation = evaluateExpression(state.expression, {
    angle: state.angle,
    ans: state.answer,
  });
  if (evaluation.ok) {
    return {
      result: formatValue(evaluation.value),
      error: null,
      canCopy: true,
      hasExpression: true,
    };
  }
  return {
    result: null,
    error: evaluation.code === 'incomplete' ? null : evaluation.code,
    canCopy: false,
    hasExpression: true,
  };
}

/** The calculator's screen state, persisted per identity on this device. */
export function useCalculator() {
  const { identity } = useLocalIdentity();
  const [state, dispatch] = useReducer(calculatorReducer, EMPTY_CALCULATOR_STATE);
  const [loadedFor, setLoadedFor] = useState<LocalIdentity | null>(null);
  const storageKey = calculatorStorageKey(identity);
  const loadedRef = useRef(false);

  useEffect(() => {
    loadedRef.current = false;
    // A partition with no stored copy (or a corrupt one) hydrates empty rather
    // than keeping the previous identity's tape on screen or writing it under
    // the new identity's key.
    const persisted = parsePersistedCalculatorState(readStorage(storageKey)) ?? {
      history: [],
      memory: null,
      angle: 'deg',
      scientific: false,
    };
    dispatch({ type: 'hydrate', payload: persisted });
    loadedRef.current = true;
    setLoadedFor(identity);
  }, [identity, storageKey]);

  const persisted = useMemo(
    () =>
      serializePersistedCalculatorState({
        history: state.history,
        memory: state.memory,
        angle: state.angle,
        scientific: state.scientific,
      }),
    [state.history, state.memory, state.angle, state.scientific]
  );

  useEffect(() => {
    if (loadedFor !== identity || !loadedRef.current) return;
    writeStorage(calculatorStorageKey(identity), persisted);
  }, [identity, loadedFor, persisted]);

  const update = useCallback((updater: (current: CalculatorState) => CalculatorState) => {
    dispatch({ type: 'update', updater });
  }, []);

  const view = useMemo(() => deriveCalculatorView(state), [state]);

  return {
    state,
    identity,
    view,
    hydrated: loadedFor === identity,
    digit: useCallback((digitValue: string) => update((s) => pressDigit(s, digitValue)), [update]),
    dot: useCallback(() => update(pressDot), [update]),
    operator: useCallback(
      (operator: CalculatorOperator) => update((s) => pressOperator(s, operator)),
      [update]
    ),
    func: useCallback((token: string) => update((s) => pressFunction(s, token)), [update]),
    powerTwo: useCallback(() => update(pressPowerTwo), [update]),
    factorial: useCallback(() => update(pressFactorial), [update]),
    percent: useCallback(() => update(pressPercent), [update]),
    constant: useCallback(
      (symbol: 'π' | 'e' | 'Ans') => update((s) => pressConstant(s, symbol)),
      [update]
    ),
    parenthesis: useCallback(
      (paren: '(' | ')') => update((s) => pressParenthesis(s, paren)),
      [update]
    ),
    backspace: useCallback(() => update(pressBackspace), [update]),
    clear: useCallback(() => update(pressClear), [update]),
    toggleSign: useCallback(() => update(toggleSign), [update]),
    equals: useCallback(() => update((s) => pressEquals(s)), [update]),
    memory: useCallback(
      (operation: MemoryOperation) => update((s) => pressMemory(s, operation)),
      [update]
    ),
    reuseHistory: useCallback(
      (entry: CalculatorHistoryEntry) => update((s) => reuseHistoryEntry(s, entry)),
      [update]
    ),
    clearHistory: useCallback(() => update(clearHistory), [update]),
    toggleAngle: useCallback(() => update(toggleAngle), [update]),
    toggleScientific: useCallback(() => update((s) => setScientific(s, !s.scientific)), [update]),
    toggleSecond: useCallback(() => update(toggleSecond), [update]),
    replaceExpression: useCallback(
      (expression: string) => update((s) => replaceExpression(s, expression)),
      [update]
    ),
  };
}

export type UseCalculatorReturn = ReturnType<typeof useCalculator>;
