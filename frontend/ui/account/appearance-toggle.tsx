'use client';

import { useRef, type KeyboardEvent } from 'react';

import { cn } from '@/frontend/shared/cn';
import { useAppearance } from '@/frontend/state/use-appearance';
import type { Appearance } from '@/frontend/state/appearance';
import { APPEARANCE_COPY } from './appearance-copy';

const OPTIONS: ReadonlyArray<{ value: Appearance; label: string }> = [
  { value: 'light', label: APPEARANCE_COPY.light },
  { value: 'dark', label: APPEARANCE_COPY.dark },
  { value: 'system', label: APPEARANCE_COPY.system },
];

/** A device setting, not a profile one: it stays visible to guests. */
export function AppearanceToggle() {
  const { appearance, setAppearance } = useAppearance();
  const group = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const current = OPTIONS.findIndex((option) => option.value === appearance);
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = (current + step + OPTIONS.length) % OPTIONS.length;
    const option = OPTIONS[next];
    if (!option) return;
    setAppearance(option.value);
    group.current?.querySelectorAll('button')[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border/50 bg-card/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span id="appearance-label" className="text-sm font-bold text-foreground sm:text-base">
        {APPEARANCE_COPY.label}
      </span>
      <div
        ref={group}
        role="radiogroup"
        aria-labelledby="appearance-label"
        onKeyDown={onKeyDown}
        className="flex w-full gap-1 rounded-xl border border-border/50 bg-muted/40 p-1 sm:w-auto"
      >
        {OPTIONS.map((option) => {
          const selected = option.value === appearance;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setAppearance(option.value)}
              className={cn(
                'flex-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-safe duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-20',
                selected
                  ? 'bg-selected text-selected-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
