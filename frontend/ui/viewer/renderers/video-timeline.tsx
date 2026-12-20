'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const HOVER_CAPTURE_DELAY_MS = 120;

function clock(ms: number): string {
  const whole = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1_000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * The video timeline: click or drag to seek, hover or drag to preview the
 * frame at that time, and arrow/Home/End keys for keyboard scrubbing. Time
 * always flows left-to-right, as every video player draws it.
 */
export function VideoTimeline({
  durationMs,
  positionMs,
  bufferedFraction,
  disabled,
  previews,
  previewUrl,
  onSeek,
}: {
  durationMs: number;
  positionMs: number;
  bufferedFraction: number;
  disabled?: boolean;
  /** False for local/blob media or an engine that cannot decode frames. */
  previews: boolean;
  previewUrl: (timeMs: number) => Promise<string | null>;
  onSeek: (positionMs: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [previewFrame, setPreviewFrame] = useState<string | null>(null);

  const total = Math.max(0, durationMs);
  const progress = total > 0 ? Math.min(1, Math.max(0, positionMs / total)) : 0;
  const buffered = Math.min(1, Math.max(progress, bufferedFraction));
  const previewProgress =
    hoverMs !== null && total > 0 ? Math.min(1, Math.max(0, hoverMs / total)) : null;

  function timeAtClientX(clientX: number): number | null {
    const track = trackRef.current;
    if (!track || total <= 0) return null;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(fraction * total);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || total <= 0) return;
    event.preventDefault();
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; the move handler still works without it.
    }
    const target = timeAtClientX(event.clientX);
    if (target !== null) {
      setHoverMs(target);
      onSeek(target);
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (disabled || total <= 0) return;
    const target = timeAtClientX(event.clientX);
    if (target === null) return;
    setHoverMs(target);
    if (dragging) onSeek(target);
  }

  function endDrag() {
    setDragging(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || total <= 0) return;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = positionMs - 5_000;
    else if (event.key === 'ArrowRight') next = positionMs + 5_000;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = total;
    else if (event.key === 'PageUp') next = positionMs + 10_000;
    else if (event.key === 'PageDown') next = positionMs - 10_000;
    if (next === null) return;
    event.preventDefault();
    onSeek(Math.max(0, Math.min(total, next)));
  }

  useEffect(() => {
    if (!previews || hoverMs === null || disabled) {
      setPreviewFrame(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void previewUrl(hoverMs).then((frame) => {
        if (!cancelled) setPreviewFrame(frame);
      });
    }, HOVER_CAPTURE_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [previews, hoverMs, disabled, previewUrl]);

  const showPreview = previewProgress !== null;

  return (
    <div className="relative flex w-full flex-col gap-1 py-2" dir="ltr">
      {showPreview ? (
        <div
          className="pointer-events-none absolute bottom-full z-10 mb-1 flex -translate-x-1/2 flex-col items-center gap-1 rounded-lg border border-white/20 bg-black/85 p-1 text-white shadow-lg"
          style={{ left: `${Math.min(92, Math.max(8, previewProgress * 100))}%` }}
          aria-hidden="true"
        >
          {previewFrame ? (
            <img src={previewFrame} alt="" className="h-auto max-h-20 w-auto max-w-32 rounded" />
          ) : null}
          <span className="font-digits px-1 text-[10px] tabular-nums">{clock(hoverMs ?? 0)}</span>
        </div>
      ) : null}

      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={FILE_VIEWER_COPY.videoTimeline}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(total / 1_000))}
        aria-valuenow={Math.round(Math.min(total, Math.max(0, positionMs)) / 1_000)}
        aria-valuetext={`${clock(positionMs)} ${FILE_VIEWER_COPY.of} ${clock(total)}`}
        aria-disabled={disabled || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => {
          if (!dragging) setHoverMs(null);
        }}
        onKeyDown={onKeyDown}
        className={`group relative flex h-6 w-full touch-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          disabled ? 'cursor-default opacity-60' : 'cursor-pointer'
        }`}
      >
        <span className="absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-white/25">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-white/35"
            style={{ width: `${buffered * 100}%` }}
          />
        </span>
        <span
          className="absolute inset-y-0 left-0 z-[1] flex items-center"
          style={{ width: `${progress * 100}%` }}
        >
          <span className="h-1.5 w-full rounded-full bg-primary" />
        </span>
        <span
          className="absolute z-[2] h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-primary shadow"
          style={{ left: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
}
