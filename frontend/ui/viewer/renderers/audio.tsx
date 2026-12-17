'use client';

import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { cachedPeaks, decodeChatAudio, rememberPeaks } from '@/frontend/shared/chat-audio/peaks';
import type { ChatAudioPlayer, ChatAudioState } from '@/frontend/shared/chat-audio/player';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const SPEEDS = [1, 1.25, 1.5, 2] as const;
const SKIP_MS = 10_000;

/**
 * Audio in the viewer uses the same page-level transport as chat voice notes
 * where one exists (the Android media service survives the page), and the
 * browser's own element everywhere else. Both are drawn as one waveform stage
 * with scrubbing, ±10 second skips, speed and elapsed/total — the controls
 * Spotify, Apple Music and WhatsApp put on a full-screen player.
 *
 * Nothing is cached on disk: the signed URL is short-lived by design, and a
 * failed load asks the viewer to mint a fresh one through its retry state.
 */
export function ViewerAudio({
  id,
  conversationId,
  url,
  name,
  onError,
}: {
  id: string;
  conversationId?: string;
  url: string;
  name: string;
  onError?: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const native = useRef<ChatAudioPlayer | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [nativeState, setNativeState] = useState<ChatAudioState | null>(null);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [peaks, setPeaks] = useState<number[]>(() => cachedPeaks(id) ?? []);

  useEffect(() => {
    setPlaying(false);
    setPositionMs(0);
    setDurationMs(0);
    setSpeed(1);
    setNativeState(null);
  }, [id, url]);

  useEffect(() => {
    const cached = cachedPeaks(id);
    if (cached && cached.length > 0) {
      setPeaks(cached);
      return;
    }
    let live = true;
    void decodeChatAudio(url).then((decoded) => {
      if (!live || !decoded) return;
      rememberPeaks(id, decoded.peaks);
      setPeaks(decoded.peaks);
      setDurationMs((current) => (current > 0 ? current : decoded.durationMs));
    });
    return () => {
      live = false;
    };
  }, [id, url]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: name });
    return () => {
      navigator.mediaSession.metadata = null;
    };
  }, [name]);

  // The Android service owns background playback for an attachment clip. When
  // it answers with a loaded clip the same waveform drives it instead of the
  // browser element; a generated clip has no conversation id and stays on the
  // browser transport.
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    let unsubscribe: (() => void) | null = null;
    let loaded: ChatAudioPlayer | null = null;

    void (async () => {
      try {
        const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
        const player = await chatAudioPlayer();
        if (!live || !player) return;
        loaded = player;
        native.current = player;
        const show = () => {
          if (live) setNativeState(player.getState().loaded ? player.getState() : null);
        };
        unsubscribe = player.subscribe(show);
        show();
        const refreshUrl = async () =>
          (await getChatAttachmentUrl(conversationId, id))?.url ?? null;
        const signed = await getChatAttachmentUrl(conversationId, id);
        if (signed && live) await player.load([{ id, url: signed.url, title: name }], refreshUrl);
        show();
      } catch {
        // The browser transport below remains in charge when the service is absent.
      }
    })();

    return () => {
      live = false;
      unsubscribe?.();
      loaded?.stop();
      native.current = null;
      setNativeState(null);
    };
  }, [id, conversationId, name]);

  const nativeActive = Boolean(nativeState?.loaded);
  const shownPlaying = nativeActive ? nativeState?.status === 'playing' : playing;
  const shownPositionMs = nativeActive ? (nativeState?.position ?? 0) * 1_000 : positionMs;
  const shownDurationMs = nativeActive ? (nativeState?.duration ?? 0) * 1_000 : durationMs;
  const shownSpeed = nativeActive
    ? ((nativeState?.speed as (typeof SPEEDS)[number] | undefined) ?? speed)
    : speed;

  function fail() {
    onErrorRef.current?.();
  }

  function toggle() {
    if (nativeActive && native.current) {
      if (shownPlaying) native.current.pause();
      else void native.current.play().catch(fail);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    if (shownPlaying) {
      audio.pause();
      return;
    }
    void audio.play().catch(fail);
  }

  function seek(targetMs: number) {
    const total = shownDurationMs;
    const next = Math.max(0, total > 0 ? Math.min(targetMs, total) : targetMs);
    setPositionMs(next);
    if (nativeActive && native.current) {
      native.current.seek(next / 1_000);
      return;
    }
    if (audioRef.current) audioRef.current.currentTime = next / 1_000;
  }

  function chooseSpeed(value: (typeof SPEEDS)[number]) {
    setSpeed(value);
    if (nativeActive && native.current) {
      native.current.setSpeed(value);
      return;
    }
    if (audioRef.current) audioRef.current.playbackRate = value;
  }

  return (
    <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
      <div className="flex w-full max-w-2xl flex-col gap-5 rounded-2xl border border-border/60 bg-card/70 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span className="min-w-0 truncate font-bold text-foreground">{name}</span>
          <span className="font-digits shrink-0 tabular-nums" dir="ltr">
            {clock(shownPositionMs)} / {clock(shownDurationMs)}
          </span>
        </div>

        <div className="flex items-center gap-3" dir="ltr">
          <button
            type="button"
            onClick={() => seek(shownPositionMs - SKIP_MS)}
            aria-label={FILE_VIEWER_COPY.backTen}
            className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RotateCcw size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-label={shownPlaying ? FILE_VIEWER_COPY.pause : FILE_VIEWER_COPY.play}
            aria-pressed={shownPlaying}
            className="grid size-14 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/30 transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {shownPlaying ? (
              <Pause size={22} aria-hidden="true" />
            ) : (
              <Play size={22} className="translate-x-0.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => seek(shownPositionMs + SKIP_MS)}
            aria-label={FILE_VIEWER_COPY.forwardTen}
            className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RotateCw size={18} aria-hidden="true" />
          </button>
          <AudioScrubber
            peaks={peaks}
            positionMs={shownPositionMs}
            durationMs={shownDurationMs}
            onSeek={seek}
            label={name}
            bars={44}
            height="h-14"
            showTime={false}
            className="min-w-0 flex-1"
          />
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
              aria-pressed={shownSpeed === value}
              className={`font-digits rounded-full border px-3 py-1 tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                shownSpeed === value
                  ? 'border-primary bg-primary/15 text-foreground'
                  : 'border-border/60 hover:text-foreground'
              }`}
            >
              {value}x
            </button>
          ))}
        </div>

        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          className="hidden"
          aria-hidden="true"
          onLoadedMetadata={(event: SyntheticEvent<HTMLAudioElement>) => {
            const audio = event.currentTarget;
            const seconds = audio.duration;
            if (Number.isFinite(seconds) && seconds > 0) setDurationMs(seconds * 1_000);
            audio.playbackRate = speed;
          }}
          onTimeUpdate={(event: SyntheticEvent<HTMLAudioElement>) =>
            setPositionMs(event.currentTarget.currentTime * 1_000)
          }
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={(event: SyntheticEvent<HTMLAudioElement>) => {
            setPlaying(false);
            const seconds = event.currentTarget.duration;
            if (Number.isFinite(seconds) && seconds > 0) setPositionMs(seconds * 1_000);
          }}
          onError={fail}
        />
      </div>
    </div>
  );
}

/** Seconds to `m:ss`, with ASCII digits and no locale-dependent separators. */
function clock(ms: number): string {
  const whole = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1_000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
