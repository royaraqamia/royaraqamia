import { describe, expect, it } from 'vitest';

import {
  deserializeRational,
  evaluateExpression,
  formatPlain,
  formatValue,
  normalizeExpressionInput,
  parseDecimalLiteral,
  serializeRational,
  type AngleUnit,
  type Rational,
} from '../engine';

function value(
  expression: string,
  angle: AngleUnit = 'deg',
  ans: Rational | null = null
): Rational {
  const result = evaluateExpression(expression, { angle, ans });
  if (!result.ok) throw new Error(`expected ${expression} to evaluate, got ${result.code}`);
  return result.value;
}

function display(expression: string, angle: AngleUnit = 'deg', ans: Rational | null = null) {
  return formatValue(value(expression, angle, ans));
}

describe('calculator engine — exact arithmetic', () => {
  it('answers 0.1 + 0.2 as 0.3, not binary floating point noise', () => {
    expect(display('0.1 + 0.2')).toBe('0.3');
    expect(display('0.1×0.2')).toBe('0.02');
    expect(display('1−0.9')).toBe('0.1');
  });

  it('keeps exact values through chained operations', () => {
    expect(display('(1÷3)×3')).toBe('1');
    expect(display('1÷3')).toBe('0.333333333333');
    expect(display('2÷3')).toBe('0.666666666667');
    expect(display('(1÷3)+(1÷6)')).toBe('0.5');
  });

  it('keeps large integers exact', () => {
    expect(serializeRational(value('9007199254740993+1'))).toBe('9007199254740994/1');
    expect(display('9007199254740993+1')).toBe('9.00719925474e+15');
    expect(display('2^100')).toBe('1.26765060023e+30');
    expect(serializeRational(value('2^100'))).toBe('1267650600228229401496703205376/1');
  });

  it('follows standard precedence and associativity', () => {
    expect(display('2+3×4')).toBe('14');
    expect(display('(2+3)×4')).toBe('20');
    expect(display('2^3^2')).toBe('512');
    expect(display('2^-3')).toBe('0.125');
    expect(display('-2^2')).toBe('-4');
    expect(display('(-2)^2')).toBe('4');
    expect(display('10−4−3')).toBe('3');
  });

  it('supports implicit multiplication', () => {
    expect(display('2(3+4)')).toBe('14');
    expect(display('(2+1)(3+1)')).toBe('12');
    expect(display('2π')).toBe('6.28318530718');
    expect(display('2sin(30)')).toBe('1');
  });

  it('accepts the display symbols and Arabic-Indic digits as input', () => {
    expect(display('\u0664\u0662÷\u0666')).toBe('7');
    expect(display('7×8')).toBe('56');
    expect(display('9−4')).toBe('5');
    expect(display('12÷4')).toBe('3');
    expect(normalizeExpressionInput('\u0661\u0662*\u0663')).toBe('12×3');
    expect(normalizeExpressionInput('1,234.5 - 2')).toBe('1234.5−2');
  });

  it('evaluates the Ans symbol with the previous answer', () => {
    const previous = parseDecimalLiteral('12.5');
    expect(display('Ans×2', 'deg', previous)).toBe('25');
    const failed = evaluateExpression('Ans+1');
    expect(failed).toEqual({ ok: false, code: 'unsupported' });
  });
});

describe('calculator engine — smart percent', () => {
  it('adds and subtracts a percentage of the left operand', () => {
    expect(display('200+10%')).toBe('220');
    expect(display('200−10%')).toBe('180');
    expect(display('100+10%+10%')).toBe('121');
  });

  it('multiplies and divides by the decimal fraction', () => {
    expect(display('200×10%')).toBe('20');
    expect(display('200÷10%')).toBe('2,000');
    expect(display('50%')).toBe('0.5');
  });
});

describe('calculator engine — functions and constants', () => {
  it('evaluates trigonometry in degrees and radians', () => {
    expect(display('sin(30)')).toBe('0.5');
    expect(display('cos(60)')).toBe('0.5');
    expect(display('sin(180)')).toBe('0');
    expect(display('tan(45)')).toBe('1');
    expect(display('sin(π÷2)', 'rad')).toBe('1');
    expect(display('cos(0)')).toBe('1');
    expect(display('asin(1)')).toBe('90');
    expect(display('atan(1)')).toBe('45');
    expect(display('asin(0.5)', 'rad')).toBe('0.523598775598');
  });

  it('refuses undefined tangent and inverse-trig inputs', () => {
    expect(evaluateExpression('tan(90)')).toEqual({ ok: false, code: 'domain' });
    expect(evaluateExpression('asin(2)')).toEqual({ ok: false, code: 'domain' });
    expect(evaluateExpression('acos(-1.1)')).toEqual({ ok: false, code: 'domain' });
  });

  it('evaluates logs, roots and constants', () => {
    expect(display('ln(e)')).toBe('1');
    expect(display('log(1000)')).toBe('3');
    expect(display('sqrt(9)')).toBe('3');
    expect(display('√(9)')).toBe('3');
    expect(display('√9')).toBe('3');
    expect(display('sqrt(1÷4)')).toBe('0.5');
    expect(display('sqrt(2)')).toBe('1.41421356237');
    expect(display('cbrt(27)')).toBe('3');
    expect(display('cbrt(-8)')).toBe('-2');
    expect(evaluateExpression('sqrt(-1)')).toEqual({ ok: false, code: 'domain' });
    expect(evaluateExpression('ln(0)')).toEqual({ ok: false, code: 'domain' });
  });

  it('evaluates factorials inside their domain', () => {
    expect(display('5!')).toBe('120');
    expect(display('0!')).toBe('1');
    expect(display('3!+2')).toBe('8');
    expect(evaluateExpression('(-1)!')).toEqual({ ok: false, code: 'domain' });
    expect(evaluateExpression('2.5!')).toEqual({ ok: false, code: 'domain' });
    expect(evaluateExpression('171!')).toEqual({ ok: false, code: 'tooLarge' });
  });

  it('rejects fractional powers of negative numbers', () => {
    expect(evaluateExpression('(-8)^(1÷3)')).toEqual({ ok: false, code: 'domain' });
    expect(display('(-2)^3')).toBe('-8');
  });
});

describe('calculator engine — failures and limits', () => {
  it('reports division by zero', () => {
    expect(evaluateExpression('1÷0')).toEqual({ ok: false, code: 'divisionByZero' });
    expect(evaluateExpression('0÷0')).toEqual({ ok: false, code: 'divisionByZero' });
  });

  it('treats half-typed expressions as incomplete, not errors', () => {
    expect(evaluateExpression('')).toEqual({ ok: false, code: 'incomplete' });
    expect(evaluateExpression('   ')).toEqual({ ok: false, code: 'incomplete' });
    expect(evaluateExpression('2+')).toEqual({ ok: false, code: 'incomplete' });
    expect(evaluateExpression('sin(')).toEqual({ ok: false, code: 'incomplete' });
    expect(evaluateExpression('(2+3')).toEqual({ ok: false, code: 'incomplete' });
  });

  it('reports malformed expressions as syntax errors', () => {
    expect(evaluateExpression('2+*3')).toEqual({ ok: false, code: 'syntax' });
    expect(evaluateExpression(')')).toEqual({ ok: false, code: 'syntax' });
    expect(evaluateExpression('2..3')).toEqual({ ok: false, code: 'syntax' });
    expect(evaluateExpression('foo(2)')).toEqual({ ok: false, code: 'syntax' });
    expect(evaluateExpression('1.2.3')).toEqual({ ok: false, code: 'syntax' });
  });

  it('refuses an explosion instead of freezing the tab', () => {
    expect(evaluateExpression('9^9^9')).toEqual({ ok: false, code: 'tooLarge' });
    expect(evaluateExpression('999!')).toEqual({ ok: false, code: 'tooLarge' });
  });

  it('handles scientific input notation', () => {
    expect(display('1e3+1')).toBe('1,001');
    expect(display('2e-3×1000')).toBe('2');
  });
});

describe('calculator engine — formatting', () => {
  it('groups thousands and trims trailing zeros', () => {
    expect(formatValue(parseDecimalLiteral('1234567.8900'))).toBe('1,234,567.89');
    expect(formatValue(parseDecimalLiteral('0.5000'))).toBe('0.5');
    expect(formatValue(parseDecimalLiteral('-0'))).toBe('0');
    expect(formatPlain(parseDecimalLiteral('1234567.89'))).toBe('1234567.89');
  });

  it('switches to scientific notation at the edges of a phone screen', () => {
    expect(formatValue(parseDecimalLiteral('999999999999'))).toBe('999,999,999,999');
    expect(formatValue(parseDecimalLiteral('1000000000000'))).toBe('1e+12');
    expect(formatValue(parseDecimalLiteral('0.000000001'))).toBe('1e-9');
    expect(formatValue(parseDecimalLiteral('0.00000001234'))).toBe('0.00000001234');
    expect(formatValue(parseDecimalLiteral('123456789012345'))).toBe('1.23456789012e+14');
  });

  it('rounds half up and never prints a negative zero', () => {
    expect(formatValue(value('-0.5'))).toBe('-0.5');
    expect(formatValue(value('1÷6'))).toBe('0.166666666667');
    expect(formatValue(value('2÷3'))).toBe('0.666666666667');
    expect(formatValue(parseDecimalLiteral('-0.0000000000001'))).toBe('-1e-13');
  });

  it('round-trips a persisted rational', () => {
    const rational = value('22÷7');
    expect(deserializeRational(serializeRational(rational))).toEqual(rational);
    expect(deserializeRational('nonsense')).toBeNull();
    expect(deserializeRational('1/0')).toBeNull();
    expect(deserializeRational(null)).toBeNull();
  });
});
