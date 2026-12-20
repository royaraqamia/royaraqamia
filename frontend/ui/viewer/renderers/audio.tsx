'use client';

import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import {
  CheckCircle2,
  FileText,
  ListMusic,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
} from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { cachedPeaks, decodeChatAudio, rememberPeaks } from '@/frontend/shared/chat-audio/peaks';
import type { ChatAudioPlayer, ChatAudioState } from '@/frontend/shared/chat-audio/player';
import {
  readMediaProgress,
  resumePositionMs,
  saveMediaPosition,
} from '@/frontend/shared/media-progress';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import {
  MediaPlayedButton,
  SleepTimerSelect,
  usePlayedIds,
  useSleepTimer,
} from '@/frontend/ui/chat-audio/audio-controls';
import { AUDIO_CONTROLS_COPY } from '@/frontend/ui/chat-audio/audio-controls-copy';
import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const SPEEDS = [1, 1.25, 1.5, 2] as const;
const SKIP_MS = 10_000;
const SAVE_INTERVAL_MS = 2_000;
const NO_QUEUE: readonly ViewerAudioQueueItem[] = [];

export interface ViewerAudioQueueItem {
  readonly id: string;
  readonly fileName: string;
  /** Index in the FileViewer gallery, so choosing a row moves the viewer too. */
  readonly galleryIndex: number;
}

function clock(ms: number): string {
  const whole = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1_000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Full-screen audio: waveform scrubbing, ±10s, speed, sleep timer, transcript,
 * played/resume memory, a visible queue across the thread or generated album,
 * and system Media Session transport handlers.
 *
 * In the Android shell a chat attachment is handed to the media3 service so the
 * same waveform and controls keep running with the WebView paused; generated
 * clips (no conversation id) stay on the browser transport.
 */
export function ViewerAudio({
  id,
  conversationId,
  url,
  name,
  transcript,
  queue,
  onSelectQueue,
  onError,
}: {
  id: string;
  conversationId?: string;
  url: string;
  name: string;
  transcript?: string | null;
  queue?: readonly ViewerAudioQueueItem[];
  onSelectQueue?: (galleryIndex: number) => void;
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
  const [showTranscript, setShowTranscript] = useState(false);

  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const pendingResumeRef = useRef(0);
  const lastSavedRef = useRef(0);
  const controlsRef = useRef({
    play: () => {},
    pause: () => {},
    seek: (_ms: number) => {},
    seekBy: (_deltaMs: number) => {},
  });

  const queueItems = queue ?? NO_QUEUE;
  const queueIds = useMemo(() => queueItems.map((item) => item.id), [queueItems]);
  const playedIds = usePlayedIds(queueIds);
  const activeQueueIndex = queueItems.findIndex((item) => item.id === id);
  const transcriptText = transcript?.trim() ? transcript.trim() : null;

  const { minutes: sleepMinutes, setMinutes: setSleepMinutes } = useSleepTimer(() => {
    controlsRef.current.pause();
  });

  positionRef.current = positionMs;
  durationRef.current = durationMs;

  const nativeActive = Boolean(nativeState?.loaded);
  const shownPlaying = nativeActive ? nativeState?.status === 'playing' : playing;
  const shownPositionMs = nativeActive ? (nativeState?.position ?? 0) * 1_000 : positionMs;
  const shownDurationMs = nativeActive ? (nativeState?.duration ?? 0) * 1_000 : durationMs;
  const shownSpeed = nativeActive
    ? ((nativeState?.speed as (typeof SPEEDS)[number] | undefined) ?? speed)
    : speed;
  const shownPositionRef = useRef(shownPositionMs);
  shownPositionRef.current = shownPositionMs;

  useEffect(() => {
    setPlaying(false);
    setDurationMs(0);
    setSpeed(1);
    setNativeState(null);
    setShowTranscript(false);
    const saved = readMediaProgress(id);
    const resume = resumePositionMs(saved, saved?.durationMs ?? 0);
    pendingResumeRef.current = resume;
    setPositionMs(resume);
    positionRef.current = resume;
    durationRef.current = saved?.durationMs ?? 0;
  }, [id, url]);

  // Persist the live position when switching clips or closing the viewer.
  useEffect(() => {
    return () => {
      if (durationRef.current > 0 && positionRef.current > 0) {
        saveMediaPosition(id, positionRef.current, durationRef.current);
      }
    };
  }, [id]);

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
      if (durationRef.current <= 0) {
        durationRef.current = decoded.durationMs;
        setDurationMs((current) => (current > 0 ? current : decoded.durationMs));
      }
    });
    return () => {
      live = false;
    };
  }, [id, url]);

  // The Android service owns background playback for an attachment clip.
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
          if (!live) return;
          const state = player.getState();
          setNativeState(state.loaded ? state : null);
          if (state.loaded) {
            const nextPosition = state.position * 1_000;
            const nextDuration = state.duration * 1_000;
            positionRef.current = nextPosition;
            durationRef.current = nextDuration;
            if (
              nextDuration > 0 &&
              nextPosition > 0 &&
              Date.now() - lastSavedRef.current > SAVE_INTERVAL_MS
            ) {
              lastSavedRef.current = Date.now();
              saveMediaPosition(id, nextPosition, nextDuration);
            }
          }
        };
        unsubscribe = player.subscribe(show);
        show();
        const refreshUrl = async () =>
          (await getChatAttachmentUrl(conversationId, id))?.url ?? null;
        const signed = await getChatAttachmentUrl(conversationId, id);
        if (signed && live) {
          await player.load([{ id, url: signed.url, title: name }], refreshUrl);
          if (pendingResumeRef.current > 0 && live) {
            player.seek(pendingResumeRef.current / 1_000);
            pendingResumeRef.current = 0;
          }
        }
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

  function fail() {
    onErrorRef.current?.();
  }

  function playPlayback() {
    if (nativeActive && native.current) {
      void native.current.play().catch(fail);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    void audio.play().catch(fail);
  }

  function pausePlayback() {
    if (nativeActive && native.current) {
      native.current.pause();
      return;
    }
    audioRef.current?.pause();
  }

  function toggle() {
    if (shownPlaying) pausePlayback();
    else playPlayback();
  }

  function seek(targetMs: number) {
    const total = shownDurationMs || durationRef.current;
    const next = Math.max(0, total > 0 ? Math.min(targetMs, total) : targetMs);
    setPositionMs(next);
    positionRef.current = next;
    shownPositionRef.current = next;
    if (nativeActive && native.current) {
      native.current.seek(next / 1_000);
    } else if (audioRef.current) {
      try {
        audioRef.current.currentTime = next / 1_000;
      } catch {
        // Before metadata a seek is ignored; the control follows the state.
      }
    }
    if (total > 0) {
      lastSavedRef.current = Date.now();
      saveMediaPosition(id, next, total);
    }
  }

  function seekBy(deltaMs: number) {
    seek(shownPositionRef.current + deltaMs);
  }

  function chooseSpeed(value: (typeof SPEEDS)[number]) {
    setSpeed(value);
    if (nativeActive && native.current) {
      native.current.setSpeed(value);
      return;
    }
    if (audioRef.current) audioRef.current.playbackRate = value;
  }

  controlsRef.current = {
    play: playPlayback,
    pause: pausePlayback,
    seek,
    seekBy,
  };

  // System media controls: play/pause/seek for this audio surface.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    if (typeof MediaMetadata !== 'undefined') {
      try {
        session.metadata = new MediaMetadata({ title: name });
      } catch {
        // Metadata is optional; transport handlers still work.
      }
    }
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported actions are not errors.
      }
    };
    set('play', () => controlsRef.current.play());
    set('pause', () => controlsRef.current.pause());
    set('seekbackward', (details) =>
      controlsRef.current.seekBy(-(details.seekOffset ?? 10) * 1_000)
    );
    set('seekforward', (details) => controlsRef.current.seekBy((details.seekOffset ?? 10) * 1_000));
    set('seekto', (details) => {
      if (typeof details.seekTime === 'number') controlsRef.current.seek(details.seekTime * 1_000);
    });
    return () => {
      for (const action of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'] as const) {
        set(action, null);
      }
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // Nothing to clear on a detached session.
      }
    };
  }, [name]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    try {
      session.playbackState = shownPlaying ? 'playing' : 'paused';
    } catch {
      // Playback state is advisory.
    }
    if (shownDurationMs > 0 && typeof session.setPositionState === 'function') {
      try {
        session.setPositionState({
          duration: shownDurationMs / 1_000,
          position: Math.min(shownPositionMs, shownDurationMs) / 1_000,
          playbackRate: shownSpeed,
        });
      } catch {
        // A browser may reject the state before metadata is ready.
      }
    }
  }, [shownPlaying, shownPositionMs, shownDurationMs, shownSpeed]);

  function nextInQueue(index: number): ViewerAudioQueueItem | null {
    if (!onSelectQueue) return null;
    return queueItems[index + 1] ?? null;
  }

  function advanceOrFinish() {
    const next = nextInQueue(activeQueueIndex);
    if (next) {
      onSelectQueue?.(next.galleryIndex);
      return;
    }
    setPlaying(false);
  }

  return (
    <div className="dialog-scrollbar flex h-full w-full flex-col items-center overflow-y-auto p-4 sm:p-6">
      <div className="my-auto flex w-full max-w-2xl flex-col gap-3">
        <div className="flex flex-col gap-5 rounded-2xl border border-border/60 bg-card/70 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className="min-w-0 truncate text-xs font-bold text-foreground" title={name}>
                {name}
              </span>
              <span
                className="font-digits shrink-0 text-xs tabular-nums text-muted-foreground"
                dir="ltr"
              >
                {clock(shownPositionMs)} / {clock(shownDurationMs)}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {queueItems.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const previous = queueItems[activeQueueIndex - 1];
                      if (previous) onSelectQueue?.(previous.galleryIndex);
                    }}
                    disabled={activeQueueIndex <= 0}
                    aria-label={AUDIO_CONTROLS_COPY.previousTrack}
                    title={AUDIO_CONTROLS_COPY.previousTrack}
                    className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    <SkipBack size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = queueItems[activeQueueIndex + 1];
                      if (next) onSelectQueue?.(next.galleryIndex);
                    }}
                    disabled={activeQueueIndex < 0 || activeQueueIndex >= queueItems.length - 1}
                    aria-label={AUDIO_CONTROLS_COPY.nextTrack}
                    title={AUDIO_CONTROLS_COPY.nextTrack}
                    className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    <SkipForward size={15} aria-hidden="true" />
                  </button>
                </>
              ) : null}
              {transcriptText ? (
                <button
                  type="button"
                  onClick={() => setShowTranscript((current) => !current)}
                  aria-label={
                    showTranscript
                      ? AUDIO_CONTROLS_COPY.transcriptHide
                      : AUDIO_CONTROLS_COPY.transcriptShow
                  }
                  aria-expanded={showTranscript}
                  title={
                    showTranscript
                      ? AUDIO_CONTROLS_COPY.transcriptHide
                      : AUDIO_CONTROLS_COPY.transcriptShow
                  }
                  className={`grid size-8 place-items-center rounded-full hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    showTranscript ? 'bg-accent text-foreground' : 'text-muted-foreground'
                  }`}
                >
                  <FileText size={15} aria-hidden="true" />
                </button>
              ) : null}
              <MediaPlayedButton
                id={id}
                onToggled={(nowPlayed) => {
                  if (!nowPlayed) seek(0);
                }}
              />
            </div>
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
              className="grid size-14 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/30 transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none motion-reduce:active:scale-100"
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

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div
              className="flex items-center gap-2"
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
            <SleepTimerSelect value={sleepMinutes} onChange={setSleepMinutes} />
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
              const total = Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : 0;
              if (total > 0) {
                durationRef.current = total;
                setDurationMs(total);
              }
              if (pendingResumeRef.current > 0 && total > 0) {
                const resume = Math.min(pendingResumeRef.current, Math.max(0, total - 1_000));
                pendingResumeRef.current = 0;
                try {
                  audio.currentTime = resume / 1_000;
                } catch {
                  // Before metadata a seek is ignored; the control follows state.
                }
                positionRef.current = resume;
                setPositionMs(resume);
              }
              audio.playbackRate = speed;
            }}
            onTimeUpdate={(event: SyntheticEvent<HTMLAudioElement>) => {
              const audio = event.currentTarget;
              const next = audio.currentTime * 1_000;
              positionRef.current = next;
              setPositionMs(next);
              const total = durationRef.current;
              if (total > 0 && next > 0 && Date.now() - lastSavedRef.current > SAVE_INTERVAL_MS) {
                lastSavedRef.current = Date.now();
                saveMediaPosition(id, next, total);
              }
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              const total = durationRef.current;
              if (total > 0 && positionRef.current > 0) {
                saveMediaPosition(id, positionRef.current, total);
              }
            }}
            onEnded={(event: SyntheticEvent<HTMLAudioElement>) => {
              setPlaying(false);
              const seconds = event.currentTarget.duration;
              const total =
                Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : durationRef.current;
              if (total > 0) {
                positionRef.current = total;
                setPositionMs(total);
                saveMediaPosition(id, total, total);
              }
              advanceOrFinish();
            }}
            onError={fail}
          />
        </div>

        {transcriptText && showTranscript ? (
          <section
            aria-label={AUDIO_CONTROLS_COPY.transcriptTitle}
            className="rounded-2xl border border-border/60 bg-card/60 p-4"
          >
            <h3 className="mb-2 text-xs font-bold text-foreground">
              {AUDIO_CONTROLS_COPY.transcriptTitle}
            </h3>
            <p dir="auto" className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {transcriptText}
            </p>
          </section>
        ) : null}

        {queueItems.length > 1 ? (
          <section
            aria-label={AUDIO_CONTROLS_COPY.queue}
            className="rounded-2xl border border-border/60 bg-card/60 p-3"
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <ListMusic size={14} aria-hidden="true" />
                {AUDIO_CONTROLS_COPY.queue}
              </span>
              <span className="font-digits tabular-nums">
                {(activeQueueIndex >= 0 ? activeQueueIndex : 0) + 1} {FILE_VIEWER_COPY.of}{' '}
                {queueItems.length}
              </span>
            </div>
            <ul className="mt-2 flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {queueItems.map((item) => {
                const active = item.id === id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectQueue?.(item.galleryIndex)}
                      aria-current={active ? 'true' : undefined}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-start text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        active
                          ? 'bg-primary/15 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                      }`}
                    >
                      <span className="min-w-0 truncate">{item.fileName}</span>
                      {playedIds.has(item.id) ? (
                        <CheckCircle2
                          size={13}
                          className="shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
