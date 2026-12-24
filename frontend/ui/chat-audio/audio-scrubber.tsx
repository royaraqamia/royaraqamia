'use client';

import { memo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { CHAT_AUDIO_BARS } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import { WAVEFORM_BAR_GAP, WAVEFORM_BAR_MIN_PERCENT } from '@/frontend/ui/chats/voice-waveform';
import { formatVoiceDuration } from '../chats/voice-copy';

/** One arrow press moves five seconds; Shift makes it one. */
const KEY_STEP_MS = 5_000;

/**
 * The clip's shape, as a control rather than a picture.
 *
 * A pointer press seeks to where it landed and keeps seeking while the finger
 * moves, with the bars following the finger even before the engine has caught
 * up. `touch-action: none` is what makes that possible on a phone: the thread
 * must not scroll while a member is dragging a waveform.
 *
 * The axis is always left-to-right. The page around it is RTL, but an audio
 * timeline is not: 0:00 is on the left everywhere, and the seek maths and the
 * bars agree on that direction.
 */
export const AudioScrubber = memo(function AudioScrubber({
  peaks,
  positionMs,
  durationMs,
  onSeek,
  label,
  bars = CHAT_AUDIO_BARS,
  height = 'h-7',
  tone = 'default',
  disabled = false,
  showTime = true,
  className,
}: {
  peaks: readonly number[];
  positionMs: number;
  durationMs: number;
  onSeek: (positionMs: number) => void;
  /** The clip, for a screen reader. */
  label: string;
  bars?: number;
  /** The track's height, as a Tailwind class, so the caller owns the row. */
  height?: string;
  /** On a primary bubble the bars must read against the filled background. */
  tone?: 'default' | 'onPrimary';
  /** A bubble that is not the one playing shows its shape but does not seek. */
  disabled?: boolean;
  /**
   * The `elapsed / total` line under the bars. The composer's preview draws the
   * length in its own row, so it turns this off; a bubble keeps it.
   */
  showTime?: boolean;
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [draftMs, setDraftMs] = useState<number | null>(null);

  const seekable = durationMs > 0 && !disabled;
  const shownMs = draftMs ?? positionMs;
  const ratio = seekable ? Math.min(1, Math.max(0, shownMs / durationMs)) : 0;

  const resampled =
    peaks.length === 0
      ? Array.from({ length: bars }, () => 0.12)
      : Array.from({ length: bars }, (_, index) => {
          if (peaks.length === bars) return peaks[index] ?? 0;
          // Resample by averaging the source bars this target bar covers, not
          // by copying one index: a 40-bar clip drawn in 28 bars should keep
          // the same silhouette rather than duplicate and skip bars.
          const start = Math.floor((index * peaks.length) / bars);
          const end = Math.max(start + 1, Math.floor(((index + 1) * peaks.length) / bars));
          let sum = 0;
          let count = 0;
          for (let at = start; at < Math.min(end, peaks.length); at += 1) {
            sum += peaks[at] ?? 0;
            count += 1;
          }
          return count > 0 ? sum / count : 0;
        });
  // A stored shape that was never normalised (older rows, quiet recordings)
  // still fills the control; normal shapes stay as stored. The placeholder
  // keeps its flat baseline.
  const loudest = peaks.length === 0 ? 0 : Math.max(...resampled);
  const shape =
    loudest > 0 && loudest < 0.5 ? resampled.map((peak) => Math.min(1, peak / loudest)) : resampled;

  function seekTo(clientX: number): void {
    const element = trackRef.current;
    if (!element || !seekable) return;
    const bounds = element.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const next = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width)) * durationMs;
    setDraftMs(next);
    onSeek(next);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (!seekable) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
    seekTo(event.clientX);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (!dragging) return;
    seekTo(event.clientX);
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>): void {
    if (!dragging) return;
    seekTo(event.clientX);
    setDragging(false);
    setDraftMs(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }

  /** A cancelled gesture (the OS took the pointer) ends the drag without a seek. */
  function cancelDrag(event: PointerEvent<HTMLDivElement>): void {
    if (!dragging) return;
    setDragging(false);
    setDraftMs(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!seekable) return;
    const step = event.shiftKey ? 1_000 : KEY_STEP_MS;
    const clamp = (value: number) => Math.min(durationMs, Math.max(0, value));
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      onSeek(clamp(shownMs + step));
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      onSeek(clamp(shownMs - step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onSeek(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      onSeek(durationMs);
    }
  }

  const elapsed = formatVoiceDuration(shownMs);
  const total = durationMs > 0 ? formatVoiceDuration(durationMs) : '--:--';

  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      <div
        ref={trackRef}
        role="slider"
        aria-label={label}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={seekable ? Math.round(durationMs / 1_000) : 0}
        aria-valuenow={seekable ? Math.round(shownMs / 1_000) : 0}
        aria-valuetext={`${elapsed} / ${total}`}
        aria-disabled={!seekable}
        tabIndex={disabled ? -1 : 0}
        dir="ltr"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={() => {
          setDragging(false);
          setDraftMs(null);
        }}
        onKeyDown={onKeyDown}
        className={cn(
          'grid min-w-0 touch-none select-none items-center overflow-hidden rounded-full outline-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          seekable ? (dragging ? 'cursor-grabbing' : 'cursor-pointer') : 'cursor-default',
          height
        )}
        style={{
          gridTemplateColumns: `repeat(${shape.length}, minmax(0, 1fr))`,
          columnGap: WAVEFORM_BAR_GAP,
        }}
      >
        {shape.map((peak, index) => {
          const reached = index / shape.length < ratio;
          return (
            <span
              key={index}
              aria-hidden
              className={cn(
                'block h-full w-full min-w-0 shrink rounded-full transition-opacity duration-75',
                tone === 'onPrimary' ? 'bg-primary-foreground' : 'bg-foreground',
                reached ? 'opacity-100' : 'opacity-35'
              )}
              style={{
                // A floor keeps even pauses as readable vertical pills, never
                // dots that read as a broken progress line.
                height: `${Math.max(WAVEFORM_BAR_MIN_PERCENT, Math.round(peak * 100))}%`,
                minHeight: '4px',
              }}
            />
          );
        })}
      </div>
      {showTime ? (
        <span
          className={cn(
            'font-digits text-[10px] tabular-nums opacity-70',
            tone === 'onPrimary' ? 'text-primary-foreground' : 'text-foreground'
          )}
          dir="ltr"
        >
          {elapsed} / {total}
        </span>
      ) : null}
    </div>
  );
});
