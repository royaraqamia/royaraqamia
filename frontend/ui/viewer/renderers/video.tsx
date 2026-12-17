'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const SPEEDS = [1, 1.25, 1.5, 2] as const;

/**
 * Video uses the browser's own transport (native controls, fullscreen, captions
 * when the file carries them, hardware decode) and adds the one control the
 * native element does not expose consistently: playback speed. Buffering and
 * failure are drawn over the stage instead of leaving an unexplained black box.
 */
export function ViewerVideo({
  url,
  name,
  onError,
}: {
  url: string;
  name: string;
  onError?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    setSpeed(1);
    setPhase('loading');
    const video = videoRef.current;
    if (video) video.playbackRate = 1;
  }, [url]);

  function chooseSpeed(value: (typeof SPEEDS)[number]) {
    setSpeed(value);
    if (videoRef.current) videoRef.current.playbackRate = value;
  }

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-2">
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center">
        <video
          ref={videoRef}
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label={name}
          onLoadedData={() => setPhase('ready')}
          onCanPlay={() => setPhase('ready')}
          onPlaying={() => setPhase('ready')}
          onWaiting={() => setPhase('loading')}
          onError={() => {
            setPhase('failed');
            onError?.();
          }}
          className="max-h-full max-w-full rounded-lg bg-black"
        />
        {phase === 'loading' ? (
          <span
            className="pointer-events-none absolute inset-x-0 bottom-14 flex justify-center"
            role="status"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {FILE_VIEWER_COPY.loading}
            </span>
          </span>
        ) : null}
      </div>
      <div
        className="flex items-center gap-2 text-xs text-muted-foreground"
        role="group"
        aria-label={FILE_VIEWER_COPY.speed}
      >
        <span>{FILE_VIEWER_COPY.speed}</span>
        {SPEEDS.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => chooseSpeed(value)}
            aria-pressed={speed === value}
            className={`font-digits rounded-full border px-3 py-1 tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              speed === value
                ? 'border-primary bg-primary/15 text-foreground'
                : 'border-border/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            {value}x
          </button>
        ))}
      </div>
    </div>
  );
}
