'use client';

import { cn } from '@/frontend/shared/cn';
import { AUDIO_CONTROLS_COPY } from './audio-controls-copy';

/** A single compact speed selector, replacing a row of speed chips. */
export function AudioSpeedSelect({
  value,
  options,
  onChange,
  className,
}: {
  value: number;
  options: readonly number[];
  onChange: (value: number) => void;
  className?: string;
}) {
  return (
    <select
      aria-label={AUDIO_CONTROLS_COPY.speed}
      title={AUDIO_CONTROLS_COPY.speed}
      value={String(value)}
      onChange={(event) => onChange(Number(event.target.value))}
      className={cn(
        'font-digits h-7 rounded-full border border-border/60 bg-background px-2 text-[11px] tabular-nums text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        className
      )}
    >
      {options.map((option) => (
        <option key={option} value={String(option)}>
          {option}x
        </option>
      ))}
    </select>
  );
}
