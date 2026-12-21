'use client';

import type { ReactNode } from 'react';
import { Delete } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import type { CalculatorOperator } from '@/frontend/state/calculator/use-calculator';

import { CALCULATOR_COPY } from './calculator-copy';

type KeyVariant =
  'digit' | 'operator' | 'utility' | 'function' | 'equals' | 'memory' | 'active' | 'danger';

const KEY_BASE =
  'inline-flex select-none touch-manipulation items-center justify-center rounded-2xl border font-bold transition-safe duration-75 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-40';

const KEY_VARIANTS: Record<KeyVariant, string> = {
  digit:
    'min-h-12 border-border/60 bg-card/90 text-xl tabular-nums text-foreground hover:bg-muted/60 sm:min-h-14 sm:text-2xl',
  operator:
    'min-h-12 border-border/60 bg-muted/70 text-xl text-foreground hover:bg-muted sm:min-h-14 sm:text-2xl',
  utility:
    'min-h-12 border-border/60 bg-muted/45 text-lg text-muted-foreground hover:bg-muted/80 hover:text-foreground sm:min-h-14',
  danger:
    'min-h-12 border-destructive/30 bg-destructive/10 text-lg text-destructive hover:bg-destructive/15 sm:min-h-14',
  function:
    'min-h-11 border-transparent bg-muted/50 text-sm font-semibold text-foreground/90 hover:bg-muted sm:text-[0.95rem]',
  memory:
    'min-h-11 border-border/50 bg-card/60 text-xs font-bold text-muted-foreground hover:bg-muted/60 hover:text-foreground',
  active: 'border-primary/50 bg-primary/15 text-primary hover:bg-primary/20',
  equals:
    'min-h-12 border-primary bg-primary text-xl text-primary-foreground hover:bg-primary/90 sm:min-h-14 sm:text-2xl',
};

interface KeyButtonProps {
  children: ReactNode;
  label: string;
  onPress: () => void;
  variant?: KeyVariant;
  active?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}

function KeyButton({
  children,
  label,
  onPress,
  variant = 'digit',
  active = false,
  pressed,
  disabled,
  className,
}: KeyButtonProps) {
  const shape =
    variant === 'function' || variant === 'memory'
      ? 'font-sans'
      : variant === 'equals' || variant === 'digit' || variant === 'operator'
        ? 'font-digits'
        : 'font-sans';
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        KEY_BASE,
        shape,
        KEY_VARIANTS[variant],
        active && KEY_VARIANTS.active,
        className
      )}
    >
      {children}
    </button>
  );
}

export interface CalculatorKeypadProps {
  scientific: boolean;
  second: boolean;
  angle: 'deg' | 'rad';
  hasMemory: boolean;
  onDigit: (digit: string) => void;
  onDot: () => void;
  onOperator: (operator: CalculatorOperator) => void;
  onFunction: (token: string) => void;
  onPowerTwo: () => void;
  onFactorial: () => void;
  onPercent: () => void;
  onConstant: (symbol: 'π' | 'e' | 'Ans') => void;
  onParenthesis: (paren: '(' | ')') => void;
  onClear: () => void;
  onBackspace: () => void;
  onToggleSign: () => void;
  onEquals: () => void;
  onMemory: (operation: 'clear' | 'recall' | 'add' | 'subtract' | 'store') => void;
  onToggleSecond: () => void;
  onToggleAngle: () => void;
}

/**
 * The keypad. It is laid out LTR on purpose — the digit grid and the operator
 * column stay where a member's fingers expect them in an RTL page, exactly like
 * the phone calculators this is modelled on.
 */
export function CalculatorKeypad({
  scientific,
  second,
  angle,
  hasMemory,
  onDigit,
  onDot,
  onOperator,
  onFunction,
  onPowerTwo,
  onFactorial,
  onPercent,
  onConstant,
  onParenthesis,
  onClear,
  onBackspace,
  onToggleSign,
  onEquals,
  onMemory,
  onToggleSecond,
  onToggleAngle,
}: CalculatorKeypadProps) {
  const keys = CALCULATOR_COPY.keys;
  const trig = second
    ? [
        { visible: 'sin⁻¹', label: keys.asin, token: 'asin(' },
        { visible: 'cos⁻¹', label: keys.acos, token: 'acos(' },
        { visible: 'tan⁻¹', label: keys.atan, token: 'atan(' },
      ]
    : [
        { visible: 'sin', label: keys.sin, token: 'sin(' },
        { visible: 'cos', label: keys.cos, token: 'cos(' },
        { visible: 'tan', label: keys.tan, token: 'tan(' },
      ];

  return (
    <div dir="ltr" className="flex flex-col gap-2">
      {scientific && (
        <>
          <div
            className="grid grid-cols-5 gap-1.5"
            role="group"
            aria-label={CALCULATOR_COPY.memoryLabel}
          >
            <KeyButton
              variant="memory"
              label={keys.mc}
              onPress={() => onMemory('clear')}
              disabled={!hasMemory}
            >
              MC
            </KeyButton>
            <KeyButton
              variant="memory"
              label={keys.mr}
              onPress={() => onMemory('recall')}
              disabled={!hasMemory}
            >
              MR
            </KeyButton>
            <KeyButton variant="memory" label={keys.mPlus} onPress={() => onMemory('add')}>
              M+
            </KeyButton>
            <KeyButton variant="memory" label={keys.mMinus} onPress={() => onMemory('subtract')}>
              M−
            </KeyButton>
            <KeyButton variant="memory" label={keys.ms} onPress={() => onMemory('store')}>
              MS
            </KeyButton>
          </div>

          <div
            className="grid grid-cols-4 gap-1.5"
            role="group"
            aria-label={CALCULATOR_COPY.scientific}
          >
            <KeyButton
              variant="function"
              label={CALCULATOR_COPY.second}
              onPress={onToggleSecond}
              active={second}
              pressed={second}
            >
              2nd
            </KeyButton>
            {trig.map((item) => (
              <KeyButton
                key={item.token}
                variant="function"
                label={item.label}
                onPress={() => onFunction(item.token)}
              >
                {item.visible}
              </KeyButton>
            ))}

            <KeyButton
              variant="function"
              label={`${CALCULATOR_COPY.angleLabel}: ${angle === 'deg' ? CALCULATOR_COPY.deg : CALCULATOR_COPY.rad}`}
              onPress={onToggleAngle}
              active={angle === 'rad'}
            >
              {angle === 'deg' ? 'DEG' : 'RAD'}
            </KeyButton>
            <KeyButton variant="function" label={keys.ln} onPress={() => onFunction('ln(')}>
              ln
            </KeyButton>
            <KeyButton variant="function" label={keys.log} onPress={() => onFunction('log(')}>
              log
            </KeyButton>
            <KeyButton variant="function" label={keys.sqrt} onPress={() => onFunction('√(')}>
              √
            </KeyButton>

            <KeyButton variant="function" label={keys.openParen} onPress={() => onParenthesis('(')}>
              (
            </KeyButton>
            <KeyButton
              variant="function"
              label={keys.closeParen}
              onPress={() => onParenthesis(')')}
            >
              )
            </KeyButton>
            <KeyButton variant="function" label={keys.square} onPress={onPowerTwo}>
              x²
            </KeyButton>
            <KeyButton variant="function" label={keys.power} onPress={() => onOperator('^')}>
              xʸ
            </KeyButton>

            <KeyButton variant="function" label={keys.pi} onPress={() => onConstant('π')}>
              π
            </KeyButton>
            <KeyButton variant="function" label={keys.euler} onPress={() => onConstant('e')}>
              e
            </KeyButton>
            <KeyButton variant="function" label={keys.factorial} onPress={onFactorial}>
              n!
            </KeyButton>
            <KeyButton variant="function" label={keys.ans} onPress={() => onConstant('Ans')}>
              ANS
            </KeyButton>
          </div>
        </>
      )}

      <div className="grid grid-cols-4 gap-2" role="group" aria-label={CALCULATOR_COPY.pageTitle}>
        <KeyButton variant="danger" label={keys.clear} onPress={onClear}>
          C
        </KeyButton>
        <KeyButton variant="utility" label={keys.backspace} onPress={onBackspace}>
          <Delete className="size-5" aria-hidden="true" />
        </KeyButton>
        <KeyButton variant="utility" label={keys.percent} onPress={onPercent}>
          %
        </KeyButton>
        <KeyButton variant="operator" label={keys.divide} onPress={() => onOperator('÷')}>
          ÷
        </KeyButton>

        <KeyButton label="7" onPress={() => onDigit('7')}>
          7
        </KeyButton>
        <KeyButton label="8" onPress={() => onDigit('8')}>
          8
        </KeyButton>
        <KeyButton label="9" onPress={() => onDigit('9')}>
          9
        </KeyButton>
        <KeyButton variant="operator" label={keys.multiply} onPress={() => onOperator('×')}>
          ×
        </KeyButton>

        <KeyButton label="4" onPress={() => onDigit('4')}>
          4
        </KeyButton>
        <KeyButton label="5" onPress={() => onDigit('5')}>
          5
        </KeyButton>
        <KeyButton label="6" onPress={() => onDigit('6')}>
          6
        </KeyButton>
        <KeyButton variant="operator" label={keys.subtract} onPress={() => onOperator('−')}>
          −
        </KeyButton>

        <KeyButton label="1" onPress={() => onDigit('1')}>
          1
        </KeyButton>
        <KeyButton label="2" onPress={() => onDigit('2')}>
          2
        </KeyButton>
        <KeyButton label="3" onPress={() => onDigit('3')}>
          3
        </KeyButton>
        <KeyButton variant="operator" label={keys.add} onPress={() => onOperator('+')}>
          +
        </KeyButton>

        <KeyButton variant="utility" label={keys.sign} onPress={onToggleSign}>
          ±
        </KeyButton>
        <KeyButton label="0" onPress={() => onDigit('0')}>
          0
        </KeyButton>
        <KeyButton label={keys.decimal} onPress={onDot}>
          .
        </KeyButton>
        <KeyButton variant="equals" label={keys.equals} onPress={onEquals}>
          =
        </KeyButton>
      </div>
    </div>
  );
}
