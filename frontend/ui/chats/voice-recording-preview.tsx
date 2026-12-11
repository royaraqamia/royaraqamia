'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, Trash2 } from 'lucide-react';

import { peaksOf } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { VOICE_COPY, formatVoiceDuration } from './voice-copy';
import { WAVE_BARS } from './voice-waveform';

/**
 * A capture that stopped but is not sent (ADR-0127's preview step).
 *
 * Telegram's teaching is that the clip is a message before it is a message: the
 * bar turns into a player with a bin and a send button, and the member hears
 * what the microphone heard before deciding. The bytes are the local WAV the
 * recorder already produced, so this player owns its `<audio>` rather than the
 * page-level one: nothing here has an attachment id, a conversation or a signed
 * URL, and the clip must not outlive the row.
 *
 * The shape is decoded once from the same bytes, with the same `peaksOf` the
 * sent bubble uses, so the preview and the message it becomes draw the same
 * waveform. A device without Web Audio still plays: the bars go flat, the sound
 * does not.
 */
export function VoiceRecordingPreview({
  file,
  durationMs,
  onDiscard,
  className,
}: {
  file: File;
  /** What the recorder counted; the audio's own metadata corrects it once read. */
  durationMs: number;
  onDiscard: () => void;
  className?: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [metaDurationMs, setMetaDurationMs] = useState(0);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [url, setUrl] = useState<string | null>(null);

  // The clip's bytes, as a URL the `<audio>` can read; revoked with the row.
  useEffect(() => {
    setPositionMs(0);
    setMetaDurationMs(0);
    setPeaks([]);
    setPlaying(false);
    setUrl(null);
    if (typeof URL.createObjectURL !== 'function') return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  // One decode per clip, for the shape only. A failure leaves flat bars.
  useEffect(() => {
    if (typeof AudioContext === 'undefined') return;
    let live = true;
    const context = new AudioContext();
    void file
      .arrayBuffer()
      .then((bytes) => context.decodeAudioData(bytes))
      .then((decoded) => {
        if (live) setPeaks(peaksOf(decoded.getChannelData(0), WAVE_BARS));
      })
      .catch(() => undefined)
      .finally(() => void context.close());
    return () => {
      live = false;
    };
  }, [file]);

  // A row that goes away must not keep the sound running. The element is
  // mounted before this effect runs, so the copy is the row's own `<audio>`.
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio && !audio.paused) audio.pause();
    };
  }, []);

  const duration = metaDurationMs > 0 ? metaDurationMs : Math.max(0, durationMs);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    // A browser that cannot hand out a blob URL still shows the shape; there is
    // simply nothing to play.
    if (!audio || !url) return;
    if (audio.paused) {
      void audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }, [url]);

  const seek = useCallback((next: number) => {
    const audio = audioRef.current;
    const clamped = Math.max(0, next);
    if (audio) audio.currentTime = clamped / 1_000;
    setPositionMs(clamped);
  }, []);

  return (
    <div
      role="group"
      aria-label={VOICE_COPY.preview}
      className={cn(
        'flex min-h-11 w-full items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-2 py-1.5',
        className
      )}
    >
      <button
        type="button"
        onClick={onDiscard}
        aria-label={VOICE_COPY.removeRecording}
        className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted/60 hover:text-destructive"
      >
        <Trash2 size={15} />
      </button>

      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? VOICE_COPY.pause : VOICE_COPY.play}
        aria-pressed={playing}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground/10"
      >
        {playing ? <Pause size={14} /> : <Play size={14} className="translate-x-0.5" />}
      </button>

      <AudioScrubber
        peaks={peaks}
        positionMs={positionMs}
        durationMs={duration}
        onSeek={seek}
        label={VOICE_COPY.voiceNote}
        bars={WAVE_BARS}
        height="h-6"
        showTime={false}
        className="flex-1"
      />

      <span
        aria-hidden
        className="font-digits shrink-0 text-[11px] tabular-nums text-muted-foreground"
        dir="ltr"
      >
        {formatVoiceDuration(duration)}
      </span>

      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="metadata"
        className="hidden"
        aria-hidden
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setMetaDurationMs(seconds * 1_000);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setPositionMs(event.currentTarget.currentTime * 1_000)}
        onEnded={() => {
          setPlaying(false);
          setPositionMs(0);
        }}
        onError={() => setPlaying(false)}
      />
    </div>
  );
}
