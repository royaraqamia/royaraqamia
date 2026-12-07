'use client';

import { useEffect, useRef, useState } from 'react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const SPEEDS = [1, 1.5, 2] as const;

/**
 * Audio in the viewer keeps the browser's own transport (seek, scrubbing,
 * lock-screen controls where the OS provides them) and adds only the speed
 * choices the chat voice note already offers. Nothing is cached on disk.
 */
export function ViewerAudio({ url, name }: { url: string; name: string }) {
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: name });
    return () => {
      navigator.mediaSession.metadata = null;
    };
  }, [name]);

  return (
    <div className="flex w-full max-w-2xl flex-col items-center gap-4 p-6">
      <audio
        ref={audio}
        src={url}
        controls
        preload="metadata"
        className="w-full"
        aria-label={name}
      />
      <div
        className="flex items-center gap-2 text-xs"
        role="group"
        aria-label={FILE_VIEWER_COPY.speed}
      >
        <span className="opacity-70">{FILE_VIEWER_COPY.speed}</span>
        {SPEEDS.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setSpeed(value)}
            aria-pressed={speed === value}
            className={`rounded-full border px-3 py-1 transition-colors ${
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
