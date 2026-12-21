/**
 * The calculator's arithmetic, with no React and no dependency.
 *
 * Every finite decimal is an exact rational (`n / d`, both BigInt), so the
 * answers match what a member typed rather than what binary floating point
 * approximated: `0.1 + 0.2` is `0.3`, `(1 / 3) * 3` is `1`, and a 20-digit
 * integer stays exact. Irrational functions (`sin`, `ln`, `sqrt`, a fractional
 * power) go through one 15-significant-digit decimal path and come back as a
 * rational, so chaining through them is predictable and the display rounds to
 * the same 12 significant digits every calculator uses.
 *
 * The module is deliberately free of browser and framework imports: the UI
 * owns keyboard and layout, this owns "what does this expression equal".
 */

import { toLatinDigits } from '@/shared/contracts/text';

/** Where an angle function reads its argument. */
export type AngleUnit = 'deg' | 'rad';

/** Why an expression could not be evaluated. */
export type CalcErrorCode =
  'incomplete' | 'syntax' | 'divisionByZero' | 'domain' | 'tooLarge' | 'unsupported';

/** A normalized rational: `d > 0`, `gcd(|n|, d) = 1`, zero is `0/1`. */
export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}

export type CalcFailure = { readonly ok: false; readonly code: CalcErrorCode };
export type CalcSuccess = { readonly ok: true; readonly value: Rational };
export type CalcResult = CalcSuccess | CalcFailure;

export interface EvaluateOptions {
  /** Degrees by default: the school convention this product is built for. */
  angle?: AngleUnit;
  /** The previous answer, named `Ans` in an expression. */
  ans?: Rational | null;
}

/** Longest expression the editor accepts, so a paste cannot freeze a phone. */
export const MAX_EXPRESSION_LENGTH = 250;

/** Significant digits the engine keeps from an irrational function result. */
const FUNCTION_SIGNIFICANT_DIGITS = 15;

/** Significant digits the display paints before switching to scientific form. */
export const DISPLAY_SIGNIFICANT_DIGITS = 12;

/** Largest integer factorial this engine evaluates exactly (170! fits a double). */
const MAX_FACTORIAL = 170;

/**
 * Largest numerator or denominator the exact path carries, in decimal digits.
 * Past this the answer is no longer readable on a phone anyway, and letting a
 * BigInt grow unbounded is how a calculator tab locks up on `9^9^9`.
 */
const MAX_BIGINT_DIGITS = 1000;

const MAX_POWER_EXPONENT = BigInt(10000);

export const ZERO: Rational = { n: BigInt(0), d: BigInt(1) };
export const ONE: Rational = { n: BigInt(1), d: BigInt(1) };

class CalcEngineError extends Error {
  readonly code: CalcErrorCode;

  constructor(code: CalcErrorCode) {
    super(code);
    this.code = code;
  }
}

function fail(code: CalcErrorCode): never {
  throw new CalcEngineError(code);
}

function absBig(value: bigint): bigint {
  return value < BigInt(0) ? -value : value;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = absBig(a);
  let y = absBig(b);
  while (y !== BigInt(0)) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x;
}

function isTooLarge(value: bigint): boolean {
  // Hex is one cheap pass and ~3.32 bits per char; 1000 decimal digits is ~830
  // hex chars. Comparing the length avoids converting a huge value back to base 10.
  return absBig(value).toString(16).length > Math.ceil(MAX_BIGINT_DIGITS * 3.322) + 1;
}

/** Normalizes `n / d`, throwing `divisionByZero` and `tooLarge` at the boundary. */
export function make(n: bigint, d: bigint): Rational {
  if (d === BigInt(0)) fail('divisionByZero');
  if (n === BigInt(0)) return ZERO;
  let num = n;
  let den = d;
  if (den < BigInt(0)) {
    num = -num;
    den = -den;
  }
  const divisor = gcd(num, den);
  num /= divisor;
  den /= divisor;
  if (isTooLarge(num) || isTooLarge(den)) fail('tooLarge');
  return { n: num, d: den };
}

export function fromBigInt(value: bigint): Rational {
  if (isTooLarge(value)) fail('tooLarge');
  return value === BigInt(0) ? ZERO : { n: value, d: BigInt(1) };
}

export function isZero(value: Rational): boolean {
  return value.n === BigInt(0);
}

/** Whether a rational is an integer. */
export function isInteger(value: Rational): boolean {
  return value.d === BigInt(1);
}

export function add(a: Rational, b: Rational): Rational {
  return make(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function sub(a: Rational, b: Rational): Rational {
  return make(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function mul(a: Rational, b: Rational): Rational {
  return make(a.n * b.n, a.d * b.d);
}

export function div(a: Rational, b: Rational): Rational {
  if (b.n === BigInt(0)) fail('divisionByZero');
  return make(a.n * b.d, a.d * b.n);
}

export function neg(a: Rational): Rational {
  return a.n === BigInt(0) ? ZERO : { n: -a.n, d: a.d };
}

export function abs(a: Rational): Rational {
  return a.n < BigInt(0) ? neg(a) : a;
}

export function compare(a: Rational, b: Rational): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Parses a decimal or scientific-notation literal into an exact rational. */
export function parseDecimalLiteral(raw: string): Rational {
  const text = raw.trim().replace(/^\+/, '');
  const match = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) fail('syntax');
  const [, sign, whole = '', fraction = '', exponent = '0'] = match;
  if (whole === '' && fraction === '') fail('syntax');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '') || '0';
  const exp = Number(exponent);
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > MAX_BIGINT_DIGITS) fail('tooLarge');
  let num = BigInt(digits);
  let den = BigInt(1);
  const scale = exp - fraction.length;
  if (scale > 0) {
    num *= BigInt(10) ** BigInt(scale);
  } else if (scale < 0) {
    den = BigInt(10) ** BigInt(-scale);
  }
  if (sign === '-') num = -num;
  return make(num, den);
}

/** A decimal string rounded to `significant` digits becomes the rational we keep. */
function rationalFromNumber(value: number, significant = FUNCTION_SIGNIFICANT_DIGITS): Rational {
  if (Number.isNaN(value)) fail('domain');
  if (!Number.isFinite(value)) fail('tooLarge');
  // `toPrecision` uses exponent form past its precision; the literal parser
  // understands that form already.
  return parseDecimalLiteral(value === 0 ? '0' : value.toPrecision(significant));
}

/** Converts a rational to a JS number without overflowing the 308-digit doubles. */
function rationalToNumber(value: Rational): number {
  if (value.n === BigInt(0)) return 0;
  const sign = value.n < BigInt(0) ? -1 : 1;
  const num = absBig(value.n);
  const den = value.d;
  const digitsNum = num.toString().length;
  const digitsDen = den.toString().length;
  const largest = Math.max(digitsNum, digitsDen);
  if (largest <= 300) return (sign * Number(num)) / Number(den);
  const shift = largest - 280;
  const scale = BigInt(10) ** BigInt(shift);
  const scaledNum = num / scale === BigInt(0) ? num : num / scale;
  const scaledDen = den / scale === BigInt(0) ? den : den / scale;
  const result = (sign * Number(scaledNum)) / Number(scaledDen);
  if (!Number.isFinite(result)) fail('tooLarge');
  return result;
}

/** Rounds `num / den` (both non-negative) to the nearest integer, halves up. */
function roundRatio(num: bigint, den: bigint): bigint {
  const quotient = num / den;
  const remainder = num % den;
  return remainder * BigInt(2) >= den ? quotient + BigInt(1) : quotient;
}

/** floor(log10(|value|)) exactly for a non-zero rational. */
function decimalExponent(num: bigint, den: bigint): number {
  let exponent = num.toString().length - den.toString().length;
  if (exponent >= 0) {
    if (num < den * BigInt(10) ** BigInt(exponent)) exponent -= 1;
  } else if (num * BigInt(10) ** BigInt(-exponent) < den) {
    exponent -= 1;
  }
  return exponent;
}

function groupThousands(integerPart: string): string {
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function trimFraction(fraction: string): string {
  return fraction.replace(/0+$/, '');
}

export interface FormatOptions {
  /** Paint thousands separators (`123,456.7`). Off for copy and insertion. */
  grouping?: boolean;
  /** Significant digits before rounding. Defaults to 12. */
  significant?: number;
}

/**
 * The one number formatter the display, history and clipboard share.
 *
 * Scientific notation starts at `10^12` and below `10^-8`, matching the way
 * big-brand calculators hand long numbers to a phone screen. Trailing zeros
 * are never painted; negative zero cannot be produced because zero has no sign.
 */
export function formatValue(value: Rational, options: FormatOptions = {}): string {
  const grouping = options.grouping ?? true;
  const significant = Math.max(1, Math.min(15, options.significant ?? DISPLAY_SIGNIFICANT_DIGITS));
  if (value.n === BigInt(0)) return '0';

  const negative = value.n < BigInt(0);
  const num = absBig(value.n);
  const den = value.d;
  const exponent = decimalExponent(num, den);
  const sign = negative ? '-' : '';

  if (exponent >= significant || exponent <= -9) {
    // value = m * 10^(exponent); m in [1, 10). Round m * 10^(significant - 1).
    const shift = significant - 1 - exponent;
    let mantissa =
      shift >= 0
        ? roundRatio(num * BigInt(10) ** BigInt(shift), den)
        : roundRatio(num, den * BigInt(10) ** BigInt(-shift));
    let adjustedExponent = exponent;
    if (mantissa >= BigInt(10) ** BigInt(significant)) {
      mantissa /= BigInt(10);
      adjustedExponent += 1;
    }
    const digits = mantissa.toString().padStart(significant, '0');
    const whole = digits.slice(0, 1);
    const fraction = trimFraction(digits.slice(1));
    const expText = `e${adjustedExponent >= 0 ? '+' : '-'}${Math.abs(adjustedExponent)}`;
    return `${sign}${whole}${fraction ? `.${fraction}` : ''}${expText}`;
  }

  const fractionDigits = Math.max(0, significant - 1 - exponent);
  const scaled = roundRatio(num * BigInt(10) ** BigInt(fractionDigits), den);
  let scaledText = scaled.toString();

  if (fractionDigits === 0) {
    const whole = grouping ? groupThousands(scaledText) : scaledText;
    return `${sign}${whole}`;
  }

  scaledText = scaledText.padStart(fractionDigits + 1, '0');
  const wholeRaw = scaledText.slice(0, scaledText.length - fractionDigits);
  const fraction = trimFraction(scaledText.slice(scaledText.length - fractionDigits));
  const whole = grouping ? groupThousands(wholeRaw) : wholeRaw;
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** Plain ungrouped form, safe to paste into another calculator or this one. */
export function formatPlain(value: Rational): string {
  return formatValue(value, { grouping: false });
}

/* -------------------------------------------------------------------------- */
/* Expression parsing                                                         */
/* -------------------------------------------------------------------------- */

type FunctionName =
  'sin' | 'cos' | 'tan' | 'asin' | 'acos' | 'atan' | 'ln' | 'log' | 'sqrt' | 'cbrt' | 'abs';

const FUNCTIONS: ReadonlySet<string> = new Set<FunctionName>([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'ln',
  'log',
  'sqrt',
  'cbrt',
  'abs',
]);

type Token =
  | { type: 'number'; value: Rational }
  | { type: 'ident'; name: string }
  | { type: 'op'; op: '+' | '-' | '*' | '/' | '^' }
  | { type: 'postfix'; op: '%' | '!' }
  | { type: 'lparen' }
  | { type: 'rparen' };

type Node =
  | { type: 'number'; value: Rational }
  | { type: 'ans' }
  | { type: 'constant'; name: 'pi' | 'e' }
  | { type: 'unary'; op: '+' | '-'; arg: Node }
  | { type: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: Node; right: Node }
  | { type: 'percent'; arg: Node }
  | { type: 'factorial'; arg: Node }
  | { type: 'call'; name: FunctionName; arg: Node };

/**
 * Different keyboards paste different minus signs, multiplication signs and
 * digit sets. One normalizer so the parser has one grammar.
 */
export function normalizeExpressionInput(raw: string): string {
  return toLatinDigits(raw)
    .replace(/[\u2010-\u2015\u2212-]/g, '−')
    .replace(/[×*]/g, '×')
    .replace(/[÷/]/g, '÷')
    .replace(/٫/g, '.')
    .replace(/[٬,\s]/g, '')
    .replace(/[^0-9.()+−×÷^%!√πa-zA-Z]/g, '')
    .slice(0, MAX_EXPRESSION_LENGTH);
}

/** Canonical ASCII-ish form for the tokenizer (keeps π and √ as characters). */
function canonicalForTokenizer(input: string): string {
  return toLatinDigits(input)
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/٫/g, '.')
    .replace(/[٬,\s]/g, '')
    .replace(/\*\*/g, '^')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3');
}

function tokenize(input: string): Token[] {
  const text = canonicalForTokenizer(input);
  const tokens: Token[] = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index]!;

    if (char >= '0' && char <= '9') {
      let end = index;
      let dots = 0;
      while (end < text.length && ((text[end]! >= '0' && text[end]! <= '9') || text[end] === '.')) {
        if (text[end] === '.') dots += 1;
        end += 1;
      }
      if (dots > 1) fail('syntax');
      // A scientific exponent only counts when digits follow it (`2e` stays
      // `2 * e`, the constant).
      const exponentMatch = /^[eE][+-]?\d+/.exec(text.slice(end));
      if (exponentMatch) end += exponentMatch[0].length;
      tokens.push({ type: 'number', value: parseDecimalLiteral(text.slice(index, end)) });
      index = end;
      continue;
    }

    if (char === '.') {
      // `.5` is a number; a lone dot is not.
      let end = index + 1;
      if (!(text[end]! >= '0' && text[end]! <= '9')) fail('syntax');
      while (end < text.length && text[end]! >= '0' && text[end]! <= '9') end += 1;
      const exponentMatch = /^[eE][+-]?\d+/.exec(text.slice(end));
      if (exponentMatch) end += exponentMatch[0].length;
      tokens.push({ type: 'number', value: parseDecimalLiteral(text.slice(index, end)) });
      index = end;
      continue;
    }

    if (char === 'π') {
      tokens.push({ type: 'ident', name: 'pi' });
      index += 1;
      continue;
    }

    if (char === '√') {
      tokens.push({ type: 'ident', name: 'sqrt' });
      index += 1;
      continue;
    }

    if (/[a-zA-Z]/.test(char)) {
      let end = index;
      while (end < text.length && /[a-zA-Z]/.test(text[end]!)) end += 1;
      const name = text.slice(index, end).toLowerCase();
      // `Ans` and constants are case-insensitive; unknown words fail the parse.
      tokens.push({ type: 'ident', name });
      index = end;
      continue;
    }

    if (char === '+' || char === '-' || char === '*' || char === '/' || char === '^') {
      tokens.push({ type: 'op', op: char });
      index += 1;
      continue;
    }

    if (char === '%' || char === '!') {
      tokens.push({ type: 'postfix', op: char });
      index += 1;
      continue;
    }

    if (char === '(') {
      tokens.push({ type: 'lparen' });
      index += 1;
      continue;
    }

    if (char === ')') {
      tokens.push({ type: 'rparen' });
      index += 1;
      continue;
    }

    fail('syntax');
  }

  return tokens;
}

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private next(): Token | undefined {
    const token = this.tokens[this.index];
    if (token) this.index += 1;
    return token;
  }

  parse(): Node {
    if (this.tokens.length === 0) fail('incomplete');
    const node = this.parseAdditive();
    const trailing = this.peek();
    if (trailing) {
      // A closing parenthesis without an opener is a syntax error, not a
      // half-typed expression.
      if (trailing.type === 'rparen') fail('syntax');
      fail('syntax');
    }
    return node;
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    for (;;) {
      const token = this.peek();
      if (token?.type !== 'op' || (token.op !== '+' && token.op !== '-')) break;
      this.next();
      const right = this.parseMultiplicative();
      left = { type: 'binary', op: token.op, left, right };
    }
    return left;
  }

  private canStartImplicit(token: Token | undefined): boolean {
    if (!token) return false;
    return token.type === 'number' || token.type === 'ident' || token.type === 'lparen';
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (token?.type === 'op' && (token.op === '*' || token.op === '/')) {
        this.next();
        const right = this.parseUnary();
        left = { type: 'binary', op: token.op, left, right };
        continue;
      }
      if (this.canStartImplicit(token)) {
        // Adjacent operands multiply: `2(3+4)`, `2π`, `2sin(30)`.
        const right = this.parseUnary();
        left = { type: 'binary', op: '*', left, right };
        continue;
      }
      break;
    }
    return left;
  }

  private parseUnary(): Node {
    const token = this.peek();
    if (token?.type === 'op' && (token.op === '+' || token.op === '-')) {
      this.next();
      const arg = this.parseUnary();
      return { type: 'unary', op: token.op, arg };
    }
    return this.parsePercent();
  }

  /**
   * `%` sits above a power but below unary signs: `5!^2%` is `(5!^2)%`, so a
   * member pressing percent after squaring gets a percentage of the squared
   * value, not an exponent of 0.02. `100+10%` still reaches the additive
   * evaluator as a direct percent node, which is what smart percent reads.
   */
  private parsePercent(): Node {
    let node = this.parsePower();
    for (;;) {
      const token = this.peek();
      if (token?.type !== 'postfix' || token.op !== '%') break;
      this.next();
      node = { type: 'percent', arg: node };
    }
    return node;
  }

  private parsePower(): Node {
    const base = this.parseFactorial();
    const token = this.peek();
    if (token?.type === 'op' && token.op === '^') {
      this.next();
      // Right-associative and the exponent may carry its own sign: `2^3^2` is
      // `2^(3^2)`, `2^-3` is `1/8`. The exponent stops before `%`, so `5^2%`
      // is a percentage of the power rather than `5^(0.02)`.
      const exponent = this.parseExponent();
      return { type: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  }

  private parseExponent(): Node {
    const token = this.peek();
    if (token?.type === 'op' && (token.op === '+' || token.op === '-')) {
      this.next();
      const arg = this.parseExponent();
      return { type: 'unary', op: token.op, arg };
    }
    return this.parsePower();
  }

  private parseFactorial(): Node {
    let node = this.parsePrimary();
    for (;;) {
      const token = this.peek();
      if (token?.type !== 'postfix' || token.op !== '!') break;
      this.next();
      node = { type: 'factorial', arg: node };
    }
    return node;
  }

  private parsePrimary(): Node {
    const token = this.next();
    if (!token) fail('incomplete');

    if (token.type === 'number') return { type: 'number', value: token.value };

    if (token.type === 'lparen') {
      const inner = this.parseAdditive();
      const closing = this.next();
      if (!closing) fail('incomplete');
      if (closing.type !== 'rparen') fail('syntax');
      return inner;
    }

    if (token.type === 'ident') {
      const name = token.name;
      if (name === 'ans') return { type: 'ans' };
      if (name === 'pi') return { type: 'constant', name: 'pi' };
      if (name === 'e') return { type: 'constant', name: 'e' };
      if (FUNCTIONS.has(name)) {
        const fn = name as FunctionName;
        const next = this.peek();
        if (next?.type === 'lparen') {
          this.next();
          const arg = this.parseAdditive();
          const closing = this.next();
          if (!closing) fail('incomplete');
          if (closing.type !== 'rparen') fail('syntax');
          return { type: 'call', name: fn, arg };
        }
        // `√9` and `sin30` read as the function applied to the next operand.
        const arg = this.parseUnary();
        return { type: 'call', name: fn, arg };
      }
      fail('syntax');
    }

    if (token.type === 'rparen') fail('syntax');
    // A binary operator with no left operand.
    if (token.type === 'op') fail('syntax');
    fail('incomplete');
  }
}

/* -------------------------------------------------------------------------- */
/* Evaluation                                                                 */
/* -------------------------------------------------------------------------- */

const PI = parseDecimalLiteral('3.14159265358979323846264338327950288');
const EULER = parseDecimalLiteral('2.71828182845904523536028747135266250');

function intermediate(value: number): Rational {
  if (Number.isNaN(value)) fail('domain');
  if (!Number.isFinite(value)) fail('tooLarge');
  // Trig snap: `sin(180°)` and `sin(π)` evaluate through floating point as
  // 1.2e-16, which rounds to 1.2e-16 rather than the 0 a member expects.
  if (Math.abs(value) < 1e-14) return ZERO;
  return rationalFromNumber(value);
}

function degreesToRadiansish(value: number): number {
  return value * (Math.PI / 180);
}

function evalTrig(name: 'sin' | 'cos' | 'tan', value: Rational, angle: AngleUnit): Rational {
  const raw = rationalToNumber(value);
  if (angle === 'deg') {
    // Exact quarter turns first, so tan(90°) is an error and sin(180°) is 0
    // without depending on floating-point pi approximation.
    if (Number.isInteger(raw)) {
      const turn = ((raw % 360) + 360) % 360;
      if (name === 'sin') {
        if (turn === 0 || turn === 180) return ZERO;
        if (turn === 90) return ONE;
        if (turn === 270) return { n: -BigInt(1), d: BigInt(1) };
      } else if (name === 'cos') {
        if (turn === 90 || turn === 270) return ZERO;
        if (turn === 0) return ONE;
        if (turn === 180) return { n: -BigInt(1), d: BigInt(1) };
      } else if (turn === 90 || turn === 270) {
        fail('domain');
      } else if (turn === 0 || turn === 180) {
        return ZERO;
      }
    }
    const radians = degreesToRadiansish(raw);
    if (name === 'sin') return intermediate(Math.sin(radians));
    if (name === 'cos') return intermediate(Math.cos(radians));
    if (Math.abs(Math.cos(radians)) < 1e-13) fail('domain');
    return intermediate(Math.tan(radians));
  }
  if (name === 'sin') return intermediate(Math.sin(raw));
  if (name === 'cos') return intermediate(Math.cos(raw));
  if (Math.abs(Math.cos(raw)) < 1e-13) fail('domain');
  return intermediate(Math.tan(raw));
}

function evalFunction(name: FunctionName, value: Rational, angle: AngleUnit): Rational {
  switch (name) {
    case 'sin':
    case 'cos':
    case 'tan':
      return evalTrig(name, value, angle);
    case 'asin':
    case 'acos':
    case 'atan': {
      const raw = rationalToNumber(value);
      if (name !== 'atan' && (raw < -1 || raw > 1)) fail('domain');
      const result =
        name === 'asin' ? Math.asin(raw) : name === 'acos' ? Math.acos(raw) : Math.atan(raw);
      const inUnit = angle === 'deg' ? result * (180 / Math.PI) : result;
      return Math.abs(inUnit) < 1e-13 ? ZERO : intermediate(inUnit);
    }
    case 'ln': {
      if (compare(value, ZERO) <= 0) fail('domain');
      return intermediate(Math.log(rationalToNumber(value)));
    }
    case 'log': {
      if (compare(value, ZERO) <= 0) fail('domain');
      return intermediate(Math.log10(rationalToNumber(value)));
    }
    case 'sqrt': {
      if (value.n < BigInt(0)) fail('domain');
      if (value.n === BigInt(0)) return ZERO;
      // Exact square roots of rationals stay exact (`sqrt(9) = 3`, `sqrt(1/4) = 1/2`).
      const exactNum = exactSqrt(value.n);
      const exactDen = exactSqrt(value.d);
      if (exactNum !== null && exactDen !== null) return make(exactNum, exactDen);
      return intermediate(Math.sqrt(rationalToNumber(value)));
    }
    case 'cbrt': {
      if (value.n === BigInt(0)) return ZERO;
      const exactNum = exactCbrt(value.n);
      const exactDen = exactCbrt(value.d);
      if (exactNum !== null && exactDen !== null) return make(exactNum, exactDen);
      return intermediate(Math.cbrt(rationalToNumber(value)));
    }
    case 'abs':
      return abs(value);
    default:
      fail('unsupported');
  }
}

function exactSqrt(value: bigint): bigint | null {
  if (value < BigInt(0)) return null;
  if (value === BigInt(0)) return BigInt(0);
  let low = BigInt(1);
  let high = BigInt(1) << BigInt(Math.floor(value.toString(2).length / 2) + 1);
  while (low <= high) {
    const mid = (low + high) >> BigInt(1);
    const square = mid * mid;
    if (square === value) return mid;
    if (square < value) low = mid + BigInt(1);
    else high = mid - BigInt(1);
  }
  return null;
}

function exactCbrt(value: bigint): bigint | null {
  const negative = value < BigInt(0);
  const target = negative ? -value : value;
  if (target === BigInt(0)) return BigInt(0);
  let low = BigInt(1);
  let high = BigInt(1) << BigInt(Math.ceil(target.toString(2).length / 3) + 1);
  while (low <= high) {
    const mid = (low + high) >> BigInt(1);
    const cube = mid * mid * mid;
    if (cube === target) return negative ? -mid : mid;
    if (cube < target) low = mid + BigInt(1);
    else high = mid - BigInt(1);
  }
  return null;
}

function powRational(base: Rational, exponent: Rational): Rational {
  if (isInteger(exponent)) {
    const power = exponent.n;
    if (power === BigInt(0)) return ONE;
    const magnitude = power < BigInt(0) ? -power : power;
    if (magnitude > MAX_POWER_EXPONENT) fail('tooLarge');
    if (isZero(base)) {
      return power > BigInt(0) ? ZERO : fail('divisionByZero');
    }
    if (base.n === BigInt(1) && base.d === BigInt(1)) return ONE;
    if (base.n === -BigInt(1) && base.d === BigInt(1)) {
      return power % BigInt(2) === BigInt(0) ? ONE : { n: -BigInt(1), d: BigInt(1) };
    }
    let resultN = BigInt(1);
    let resultD = BigInt(1);
    let factorN = power < BigInt(0) ? base.d : base.n;
    let factorD = power < BigInt(0) ? base.n : base.d;
    if (factorD < BigInt(0)) {
      factorN = -factorN;
      factorD = -factorD;
    }
    let remaining = magnitude;
    while (remaining > BigInt(0)) {
      if (remaining & BigInt(1)) {
        resultN *= factorN;
        resultD *= factorD;
        if (isTooLarge(resultN) || isTooLarge(resultD)) fail('tooLarge');
      }
      remaining >>= BigInt(1);
      if (remaining > BigInt(0)) {
        factorN *= factorN;
        factorD *= factorD;
        if (isTooLarge(factorN) || isTooLarge(factorD)) fail('tooLarge');
      }
    }
    return make(resultN, resultD);
  }

  const baseNumber = rationalToNumber(base);
  const exponentNumber = rationalToNumber(exponent);
  if (baseNumber < 0) fail('domain');
  if (baseNumber === 0) {
    if (exponentNumber > 0) return ZERO;
    fail('divisionByZero');
  }
  return intermediate(Math.pow(baseNumber, exponentNumber));
}

function factorial(value: Rational): Rational {
  if (!isInteger(value) || value.n < BigInt(0)) fail('domain');
  if (value.n > BigInt(MAX_FACTORIAL)) fail('tooLarge');
  let result = BigInt(1);
  for (let i = BigInt(2); i <= value.n; i += BigInt(1)) result *= i;
  return fromBigInt(result);
}

interface EvalContext {
  readonly angle: AngleUnit;
  readonly ans: Rational | null;
}

/** `A + B%` and `A − B%` read `B%` relative to `A`; standalone `B%` is `B / 100`. */
function relativePercent(node: Node, context: EvalContext): Rational | null {
  if (node.type === 'percent') return div(evalNode(node.arg, context), fromBigInt(BigInt(100)));
  if (node.type === 'unary' && (node.op === '-' || node.op === '+')) {
    const inner = relativePercent(node.arg, context);
    if (inner === null) return null;
    return node.op === '-' ? neg(inner) : inner;
  }
  return null;
}

function evalNode(node: Node, context: EvalContext): Rational {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'ans':
      if (context.ans === null) fail('unsupported');
      return context.ans;
    case 'constant':
      return node.name === 'pi' ? PI : EULER;
    case 'unary': {
      const value = evalNode(node.arg, context);
      return node.op === '-' ? neg(value) : value;
    }
    case 'percent':
      return div(evalNode(node.arg, context), fromBigInt(BigInt(100)));
    case 'factorial':
      return factorial(evalNode(node.arg, context));
    case 'call':
      return evalFunction(node.name, evalNode(node.arg, context), context.angle);
    case 'binary': {
      if (node.op === '+' || node.op === '-') {
        const left = evalNode(node.left, context);
        const relative = relativePercent(node.right, context);
        if (relative !== null) {
          const delta = mul(left, relative);
          return node.op === '+' ? add(left, delta) : sub(left, delta);
        }
        const right = evalNode(node.right, context);
        return node.op === '+' ? add(left, right) : sub(left, right);
      }
      const left = evalNode(node.left, context);
      if (node.op === '*') return mul(left, evalNode(node.right, context));
      if (node.op === '/') {
        const right = evalNode(node.right, context);
        if (isZero(right)) fail('divisionByZero');
        return div(left, right);
      }
      return powRational(left, evalNode(node.right, context));
    }
  }
}

/**
 * Evaluates `input`. Empty or half-typed expressions answer `incomplete`, which
 * the UI treats as "nothing to show yet" rather than an error.
 */
export function evaluateExpression(input: string, options: EvaluateOptions = {}): CalcResult {
  const trimmed = input.trim();
  if (trimmed === '') return { ok: false, code: 'incomplete' };
  if (trimmed.length > MAX_EXPRESSION_LENGTH) return { ok: false, code: 'tooLarge' };

  try {
    const tokens = tokenize(trimmed);
    const ast = new Parser(tokens).parse();
    const value = evalNode(ast, {
      angle: options.angle ?? 'deg',
      ans: options.ans ?? null,
    });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof CalcEngineError) return { ok: false, code: error.code };
    return { ok: false, code: 'syntax' };
  }
}

/** Restores a rational from its persisted string form (`n/d`), or `null` if corrupt. */
export function deserializeRational(raw: unknown): Rational | null {
  if (typeof raw !== 'string') return null;
  const match = /^(-?\d+)\/(\d+)$/.exec(raw);
  if (!match) return null;
  try {
    const n = BigInt(match[1]!);
    const d = BigInt(match[2]!);
    if (d <= BigInt(0)) return null;
    return make(n, d);
  } catch {
    return null;
  }
}

export function serializeRational(value: Rational): string {
  return `${value.n.toString()}/${value.d.toString()}`;
}
