'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, MoonStar } from 'lucide-react';

import {
  markMediaPlayed,
  subscribeMediaProgress,
  readMediaProgress,
} from '@/frontend/shared/media-progress';
import { useMediaProgress } from '@/frontend/shared/use-media-progress';
import { cn } from '@/frontend/shared/cn';
import { AUDIO_CONTROLS_COPY, SLEEP_TIMER_MINUTES, sleepTimerLabel } from './audio-controls-copy';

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

/** A small Moon select that arms a sleep timer on whichever player owns it. */
export function SleepTimerSelect({
  value,
  onChange,
  className,
}: {
  value: number | null;
  onChange: (minutes: number | null) => void;
  className?: string;
}) {
  return (
    <label className={cn('inline-flex items-center gap-1', className)}>
      <MoonStar size={13} aria-hidden="true" />
      <select
        aria-label={AUDIO_CONTROLS_COPY.sleepTimer}
        title={AUDIO_CONTROLS_COPY.sleepTimer}
        value={value === null ? '' : String(value)}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === '' ? null : Number(next));
        }}
        className="font-digits h-7 max-w-28 rounded-full border border-border/60 bg-background px-2 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <option value="">{AUDIO_CONTROLS_COPY.sleepOff}</option>
        {SLEEP_TIMER_MINUTES.map((minutes) => (
          <option key={minutes} value={String(minutes)}>
            {sleepTimerLabel(minutes)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A played/unplayed toggle backed by the shared media-progress record. */
export function MediaPlayedButton({
  id,
  className,
  onToggled,
}: {
  id: string;
  className?: string;
  onToggled?: (played: boolean) => void;
}) {
  const progress = useMediaProgress(id);
  const played = progress?.completed === true;
  const label = played ? AUDIO_CONTROLS_COPY.markUnplayed : AUDIO_CONTROLS_COPY.markPlayed;

  return (
    <button
      type="button"
      onClick={() => {
        markMediaPlayed(id, !played);
        onToggled?.(!played);
      }}
      aria-label={label}
      aria-pressed={played}
      title={label}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        played && 'text-primary',
        className
      )}
    >
      {played ? (
        <CheckCircle2 size={15} aria-hidden="true" />
      ) : (
        <Circle size={15} aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * The sleep timer for a single player engine (the full-screen viewer). The
 * inline rows share the page-level timer in ChatAudioContext instead.
 */
export function useSleepTimer(onExpire: () => void) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (minutes === null) return;
    const timer = window.setTimeout(() => {
      setMinutes(null);
      onExpireRef.current();
    }, minutes * 60_000);
    return () => window.clearTimeout(timer);
  }, [minutes]);

  return { minutes, setMinutes };
}

/** Re-renders when a stored progress record changes. */
export function usePlayedIds(ids: readonly string[]): Set<string> {
  const [played, setPlayed] = useState<Set<string>>(() => playedSet(ids));
  useEffect(() => {
    const update = () => setPlayed(playedSet(ids));
    update();
    return subscribeMediaProgress(update);
    // The ids list is the queue's identity; compare by joined key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join('|')]);
  return played;
}

function playedSet(ids: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const id of ids) {
    if (readMediaProgress(id)?.completed === true) set.add(id);
  }
  return set;
}
