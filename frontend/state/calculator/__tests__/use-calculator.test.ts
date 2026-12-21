import { describe, expect, it } from 'vitest';

import {
  evaluateExpression,
  formatValue,
  MAX_EXPRESSION_LENGTH,
  parseDecimalLiteral,
} from '@/frontend/ui/calculator/engine';

import {
  EMPTY_CALCULATOR_STATE,
  MAX_HISTORY,
  clearHistory,
  deriveCalculatorView,
  parsePersistedCalculatorState,
  pressBackspace,
  pressClear,
  pressConstant,
  pressDigit,
  pressDot,
  pressEquals,
  pressFactorial,
  pressFunction,
  pressMemory,
  pressOperator,
  pressParenthesis,
  pressPercent,
  pressPowerTwo,
  reuseHistoryEntry,
  serializePersistedCalculatorState,
  setAngle,
  setScientific,
  toggleAngle,
  toggleSecond,
  toggleSign,
  type CalculatorState,
} from '../use-calculator';

describe('calculator keypad transitions', () => {
  it('types a calculation and evaluates it on equals', () => {
    let state = EMPTY_CALCULATOR_STATE;
    state = pressDigit(state, '2');
    state = pressOperator(state, '+');
    state = pressDigit(state, '3');
    expect(state.expression).toBe('2+3');
    expect(deriveCalculatorView(state).result).toBe('5');

    state = pressEquals(state, 1000);
    expect(state.phase).toBe('evaluated');
    expect(state.answer).toEqual({ n: BigInt(5), d: BigInt(1) });
    expect(state.history[0]).toMatchObject({ expression: '2+3', result: '5', at: 1000 });
  });

  it('starts a fresh expression on a digit after equals and continues on an operator', () => {
    let state = pressEquals(pressDigit(EMPTY_CALCULATOR_STATE, '4'), 1);
    state = pressDigit(state, '7');
    expect(state.expression).toBe('7');
    expect(state.phase).toBe('editing');

    state = pressEquals(pressDigit(EMPTY_CALCULATOR_STATE, '4'), 1);
    state = pressOperator(state, '×');
    expect(state.expression).toBe('Ans×');
    state = pressDigit(state, '2');
    expect(state.expression).toBe('Ans×2');
    state = pressEquals(state, 2);
    expect(formatValue(state.answer!)).toBe('8');
    expect(state.history[0]?.expression).toBe('(4/1)×2');
  });

  it('keeps a chained history expression exact so it replays to the same answer', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '1');
    state = pressOperator(state, '÷');
    state = pressDigit(state, '3');
    state = pressEquals(state, 1);
    state = pressOperator(state, '×');
    state = pressDigit(state, '3');
    state = pressEquals(state, 2);
    expect(state.history[0]?.expression).toBe('(1/3)×3');
    expect(state.history[0]?.result).toBe('1');

    const replayed = reuseHistoryEntry(pressClear(state), state.history[0]!);
    expect(replayed.expression).toBe('(1/3)×3');
    expect(deriveCalculatorView(replayed).result).toBe('1');
  });

  it('handles leading zero, decimals and repeated dots', () => {
    let state = EMPTY_CALCULATOR_STATE;
    state = pressDot(state);
    expect(state.expression).toBe('0.');
    state = pressDigit(state, '5');
    expect(state.expression).toBe('0.5');
    state = pressDot(state);
    expect(state.expression).toBe('0.5');
    state = pressClear(state);
    state = pressDigit(state, '0');
    state = pressDigit(state, '0');
    expect(state.expression).toBe('0');
    state = pressDigit(state, '6');
    expect(state.expression).toBe('6');
  });

  it('replaces trailing operators and permits a negative operand', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '5');
    state = pressOperator(state, '×');
    state = pressOperator(state, '+');
    expect(state.expression).toBe('5+');
    state = pressOperator(state, '×');
    state = pressOperator(state, '−');
    expect(state.expression).toBe('5×−');
    state = pressOperator(state, '−');
    expect(state.expression).toBe('5×−');
    state = pressOperator(state, '÷');
    expect(state.expression).toBe('5÷');
  });

  it('starts with a minus on an empty display and ignores other operators', () => {
    let state = EMPTY_CALCULATOR_STATE;
    expect(pressOperator(state, '+').expression).toBe('');
    state = pressOperator(state, '−');
    expect(state.expression).toBe('−');
    expect(pressOperator(state, '×').expression).toBe('−');
    expect(deriveCalculatorView(state).error).toBeNull();
    state = pressDigit(state, '5');
    expect(state.expression).toBe('−5');
  });

  it('wraps a trailing operand with a function key', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '3');
    state = pressDigit(state, '0');
    state = pressFunction(state, 'sin(');
    expect(state.expression).toBe('sin(30)');
    expect(deriveCalculatorView(state).result).toBe('0.5');

    state = pressClear(state);
    state = pressDigit(state, '2');
    state = pressOperator(state, '+');
    state = pressDigit(state, '3');
    state = pressDigit(state, '0');
    state = pressFunction(state, 'sin(');
    expect(state.expression).toBe('2+sin(30)');
    expect(deriveCalculatorView(state).result).toBe('2.5');

    state = pressClear(state);
    state = pressFunction(state, '√(');
    expect(state.expression).toBe('√(');
    expect(deriveCalculatorView(state).error).toBeNull();
    state = pressDigit(state, '9');
    state = pressParenthesis(state, ')');
    expect(state.expression).toBe('√(9)');
    expect(deriveCalculatorView(state).result).toBe('3');
  });

  it('closes parentheses only when one is open and an operand is complete', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '2');
    expect(pressParenthesis(state, ')').expression).toBe('2');
    state = pressParenthesis(state, '(');
    expect(state.expression).toBe('2×(');
    expect(pressParenthesis(pressParenthesis(state, ')'), ')').expression).toBe('2×(');
    state = pressDigit(state, '3');
    state = pressParenthesis(state, ')');
    expect(state.expression).toBe('2×(3)');
    expect(deriveCalculatorView(state).result).toBe('6');
  });

  it('deletes whole function tokens on backspace and clears the rest', () => {
    let state = pressFunction(EMPTY_CALCULATOR_STATE, 'sin(');
    state = pressDigit(state, '3');
    state = pressParenthesis(state, ')');
    state = pressBackspace(state);
    expect(state.expression).toBe('sin(3');
    state = pressBackspace(state);
    expect(state.expression).toBe('sin(');
    state = pressBackspace(state);
    expect(state.expression).toBe('');
  });

  it('toggles the sign of the trailing operand and of an evaluated answer', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '5');
    state = toggleSign(state);
    expect(state.expression).toBe('−5');
    state = toggleSign(state);
    expect(state.expression).toBe('5');

    state = pressDigit(state, '2');
    state = pressOperator(state, '×');
    state = pressDigit(state, '3');
    state = toggleSign(state);
    expect(state.expression).toBe('52×−3');
    state = toggleSign(state);
    expect(state.expression).toBe('52×3');

    state = pressEquals(pressDigit(EMPTY_CALCULATOR_STATE, '8'), 1);
    state = toggleSign(state);
    expect(state.expression).toBe('−Ans');
    expect(deriveCalculatorView(state).result).toBe('-8');
  });

  it('inserts square, factorial and percent postfixes only after an operand', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '3');
    state = pressFactorial(state);
    expect(state.expression).toBe('3!');
    state = pressPowerTwo(state);
    expect(state.expression).toBe('3!^2');
    state = pressPercent(state);
    expect(state.expression).toBe('3!^2%');
    expect(deriveCalculatorView(state).result).toBe('0.36');

    expect(pressFactorial(EMPTY_CALCULATOR_STATE).expression).toBe('');
    expect(pressPowerTwo(EMPTY_CALCULATOR_STATE).expression).toBe('');
    expect(pressPercent(EMPTY_CALCULATOR_STATE).expression).toBe('');
  });

  it('inserts constants with implicit multiplication', () => {
    let state = pressDigit(EMPTY_CALCULATOR_STATE, '2');
    state = pressConstant(state, 'π');
    expect(state.expression).toBe('2×π');
    state = pressClear(state);
    state = pressDigit(state, '2');
    state = pressOperator(state, '+');
    state = pressConstant(state, 'π');
    expect(state.expression).toBe('2+π');
    state = pressConstant(state, 'Ans');
    expect(state.expression).toBe('2+π×Ans');
  });

  it('evaluates smart percent end to end', () => {
    let state = EMPTY_CALCULATOR_STATE;
    for (const key of ['2', '0', '0']) state = pressDigit(state, key);
    state = pressOperator(state, '+');
    state = pressDigit(state, '1');
    state = pressDigit(state, '0');
    state = pressPercent(state);
    expect(state.expression).toBe('200+10%');
    state = pressEquals(state, 1);
    expect(formatValue(state.answer!)).toBe('220');
  });

  it('toggles angle and second-function state', () => {
    let state = EMPTY_CALCULATOR_STATE;
    expect(state.angle).toBe('deg');
    state = toggleAngle(state);
    expect(state.angle).toBe('rad');
    expect(deriveCalculatorView(pressDigit(pressFunction(state, 'sin('), '0')).error).toBeNull();
    state = setAngle(state, 'deg');
    state = toggleSecond(state);
    expect(state.second).toBe(true);
    state = setScientific(state, true);
    expect(state.scientific).toBe(true);
  });

  it('reuses a history entry and clears history without touching the answer', () => {
    let state = pressEquals(pressDigit(EMPTY_CALCULATOR_STATE, '9'), 10);
    const entry = state.history[0]!;
    state = pressDigit(state, '2');
    state = reuseHistoryEntry(state, entry);
    expect(state.expression).toBe('9');
    expect(state.phase).toBe('editing');
    state = clearHistory(state);
    expect(state.history).toEqual([]);
    expect(state.answer).toEqual({ n: BigInt(9), d: BigInt(1) });
  });

  it('caps history at the configured limit', () => {
    let state = EMPTY_CALCULATOR_STATE;
    for (let index = 0; index < MAX_HISTORY + 5; index += 1) {
      state = pressDigit(pressClear(state), String(index % 10));
      state = pressEquals(state, index);
    }
    expect(state.history).toHaveLength(MAX_HISTORY);
  });

  it('keeps resolved history expressions within the editor limit', () => {
    const answer = parseDecimalLiteral('1.234567890123456789012345678901');
    const shortExpression = `${Array.from({ length: 10 }, () => 'Ans').join('+')}+1`;
    const resolved = pressEquals(
      { ...EMPTY_CALCULATOR_STATE, expression: shortExpression, answer, phase: 'editing' },
      1
    );
    expect(resolved.history).toHaveLength(1);
    const entry = resolved.history[0]!;
    expect(entry.expression.length).toBeLessThanOrEqual(MAX_EXPRESSION_LENGTH);
    expect(reuseHistoryEntry(pressClear(resolved), entry).expression).toBe(entry.expression);

    const longExpression = `${Array.from({ length: 20 }, () => 'Ans').join('+')}+1`;
    const skipped = pressEquals(
      { ...EMPTY_CALCULATOR_STATE, expression: longExpression, answer, phase: 'editing' },
      1
    );
    expect(skipped.phase).toBe('evaluated');
    expect(skipped.history).toEqual([]);
  });

  it('does not record incomplete or invalid expressions', () => {
    expect(pressEquals(EMPTY_CALCULATOR_STATE, 1)).toBe(EMPTY_CALCULATOR_STATE);
    const incomplete = pressDigit(pressOperator(pressDigit(EMPTY_CALCULATOR_STATE, '2'), '+'), '3');
    const half = pressOperator(incomplete, '+');
    expect(pressEquals(half, 1)).toBe(half);
    const invalid = { ...EMPTY_CALCULATOR_STATE, expression: '2+*3' };
    expect(pressEquals(invalid, 1)).toBe(invalid);
  });

  it('derives the view, error codes and copy affordance', () => {
    expect(deriveCalculatorView(EMPTY_CALCULATOR_STATE)).toEqual({
      result: null,
      error: null,
      canCopy: false,
      hasExpression: false,
    });
    expect(deriveCalculatorView({ ...EMPTY_CALCULATOR_STATE, expression: '2+' })).toMatchObject({
      result: null,
      error: null,
    });
    expect(deriveCalculatorView({ ...EMPTY_CALCULATOR_STATE, expression: '1÷0' }).error).toBe(
      'divisionByZero'
    );
    expect(deriveCalculatorView({ ...EMPTY_CALCULATOR_STATE, expression: '()' }).error).toBe(
      'syntax'
    );
    expect(deriveCalculatorView({ ...EMPTY_CALCULATOR_STATE, expression: '2+3' })).toEqual({
      result: '5',
      error: null,
      canCopy: true,
      hasExpression: true,
    });
  });
});

describe('calculator memory', () => {
  function evaluated(input: string): CalculatorState {
    return pressEquals({ ...EMPTY_CALCULATOR_STATE, expression: input }, 1);
  }

  it('stores, recalls, adds and subtracts exact values', () => {
    let state = pressMemory(evaluated('1÷3'), 'store');
    expect(state.memory).toEqual({ n: BigInt(1), d: BigInt(3) });

    state = pressMemory(state, 'add');
    expect(state.memory).toEqual({ n: BigInt(2), d: BigInt(3) });

    state = pressMemory(state, 'subtract');
    expect(state.memory).toEqual({ n: BigInt(1), d: BigInt(3) });

    state = pressClear(state);
    state = pressMemory(state, 'recall');
    expect(state.expression).toBe('0.333333333333');
    state = pressMemory(state, 'clear');
    expect(state.memory).toBeNull();
    expect(pressMemory(state, 'recall')).toBe(state);
  });

  it('recalls after an operand with multiplication and keeps negative values grouped', () => {
    let state = pressMemory({ ...EMPTY_CALCULATOR_STATE, expression: '−2' }, 'store');
    state = pressClear(state);
    state = pressDigit(state, '5');
    state = pressMemory(state, 'recall');
    expect(state.expression).toBe('5×(−2)');
    expect(deriveCalculatorView(state).result).toBe('-10');
  });

  it('ignores memory arithmetic when the expression is not valid', () => {
    const state = { ...EMPTY_CALCULATOR_STATE, expression: '2+' };
    expect(pressMemory(state, 'store')).toBe(state);
  });
});

describe('calculator persistence', () => {
  it('round-trips angle, scientific mode, history and exact memory', () => {
    const state: CalculatorState = {
      ...pressEquals(pressDigit(EMPTY_CALCULATOR_STATE, '2'), 7),
      angle: 'rad',
      scientific: true,
      memory: parseDecimalLiteral('3.141592653589793'),
    };
    const restored = parsePersistedCalculatorState(serializePersistedCalculatorState(state));
    expect(restored).toEqual({
      history: state.history,
      memory: state.memory,
      angle: 'rad',
      scientific: true,
    });
  });

  it('drops corrupt storage rather than rendering it', () => {
    expect(parsePersistedCalculatorState(null)).toBeNull();
    expect(parsePersistedCalculatorState('not json')).toBeNull();
    expect(parsePersistedCalculatorState('{"v":2}')).toBeNull();
    const malformed = parsePersistedCalculatorState(
      JSON.stringify({
        v: 1,
        history: [
          { expression: '', result: '5' },
          null,
          { expression: '1+1', result: '2', id: 'x' },
        ],
        memory: 'bad',
        angle: 'turn',
        scientific: 'yes',
      })
    );
    expect(malformed).toEqual({
      history: [{ id: 'x', expression: '1+1', result: '2', at: 0 }],
      memory: null,
      angle: 'deg',
      scientific: false,
    });
  });

  it('evaluates a persisted history expression as written', () => {
    const result = evaluateExpression('1+1');
    expect(result.ok && formatValue(result.value)).toBe('2');
  });
});
