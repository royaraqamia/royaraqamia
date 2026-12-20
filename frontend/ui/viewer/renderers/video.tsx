'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type SyntheticEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import {
  AudioLines,
  Captions,
  CheckCircle2,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';

import {
  readMediaProgress,
  resumePositionMs,
  saveMediaPosition,
} from '@/frontend/shared/media-progress';
import type { ChatAudioPlayer } from '@/frontend/shared/chat-audio/player';
import type { FileViewerTextTrack } from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_COPY } from '../file-viewer-copy';
import { captureVideoFrame } from './video-frames';
import { VideoTimeline } from './video-timeline';

const SPEEDS = [1, 1.25, 1.5, 2] as const;
type VideoSpeed = (typeof SPEEDS)[number];
const NO_TRACKS: readonly FileViewerTextTrack[] = [];

/** Refresh a signed URL before its one-minute lifetime can lapse. */
const URL_REFRESH_MS = 45_000;
const URL_STALE_MS = 45_000;
const SAVE_INTERVAL_MS = 2_000;
const SEEK_STEP_MS = 10_000;
const DOUBLE_TAP_MS = 320;
const SEEK_NOTICE_MS = 900;

function clock(ms: number): string {
  const whole = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1_000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function isNetworkUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const bridge = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return bridge?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

function initialSubtitle(tracks: readonly FileViewerTextTrack[]): string {
  const index = tracks.findIndex((track) => track.default === true);
  return index >= 0 ? String(index) : 'off';
}

function trackLabel(
  track: { label?: string; language?: string } | undefined,
  index: number
): string {
  const label = track?.label?.trim();
  if (label) return label;
  const language = track?.language?.trim();
  if (language) return language;
  return `${FILE_VIEWER_COPY.captions} ${index + 1}`;
}

function syncMediaPositionState(positionMs: number, durationMs: number): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const session = navigator.mediaSession;
  if (typeof session.setPositionState !== 'function') return;
  if (!(durationMs > 0)) return;
  try {
    session.setPositionState({
      duration: durationMs / 1_000,
      position: Math.min(durationMs, Math.max(0, positionMs)) / 1_000,
      playbackRate: 1,
    });
  } catch {
    // Some browsers reject a position state before metadata is ready.
  }
}

/**
 * The video reader: a custom transport with a scrubbable timeline whose
 * hover/drag preview draws real frames, captions when tracks exist, PiP and
 * background-audio affordances when the platform offers them, ±10s double-tap
 * side zones, persisted resume/completed state per attachment, and signed-URL
 * refresh so a clip longer than the URL lifetime keeps playing.
 *
 * On the Android shell, "audio only" hands the clip to the native media3
 * service so the same controls keep working with the WebView in the background.
 */
export function ViewerVideo({
  id,
  url,
  name,
  tracks = NO_TRACKS,
  resolveUrl,
  onError,
}: {
  id: string;
  url: string;
  name: string;
  tracks?: readonly FileViewerTextTrack[];
  /** Mint a fresh signed URL for this attachment; absent for local/generated files. */
  resolveUrl?: () => Promise<string | null>;
  onError?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  const resolveUrlRef = useRef(resolveUrl);
  onErrorRef.current = onError;
  resolveUrlRef.current = resolveUrl;

  const [sourceUrl, setSourceUrl] = useState(url);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [bufferedFraction, setBufferedFraction] = useState(0);
  const [speed, setSpeed] = useState<VideoSpeed>(1);
  const [muted, setMuted] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [seekNotice, setSeekNotice] = useState<{ side: 'back' | 'forward'; key: number } | null>(
    null
  );
  const [pipSupported, setPipSupported] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [backgroundSupported, setBackgroundSupported] = useState(false);
  const [nativeSupported, setNativeSupported] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const [nativeActive, setNativeActive] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState(() => initialSubtitle(tracks));
  const [detectedTracks, setDetectedTracks] = useState<Array<{ label: string; language: string }>>(
    []
  );

  const playingRef = useRef(false);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const speedRef = useRef<VideoSpeed>(1);
  const lastSavedRef = useRef(0);
  const lastRefreshAtRef = useRef(Date.now());
  const refreshingRef = useRef(false);
  const recoveryRef = useRef(false);
  const resumeAppliedRef = useRef(false);
  const resumeOnReloadRef = useRef<{ timeMs: number; playing: boolean } | null>(null);
  const lastTapRef = useRef<{ at: number; side: 'back' | 'forward' } | null>(null);
  const lastTouchAtRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const audioOnlyRef = useRef(false);
  const nativeRef = useRef<ChatAudioPlayer | null>(null);
  const nativeUnsubRef = useRef<(() => void) | null>(null);
  const nativeActiveRef = useRef(false);

  playingRef.current = playing;
  positionRef.current = positionMs;
  durationRef.current = durationMs;
  speedRef.current = speed;
  audioOnlyRef.current = audioOnly;
  nativeActiveRef.current = nativeActive;

  const applySubtitleMode = useCallback((value: string) => {
    const list = videoRef.current?.textTracks;
    if (!list) return;
    const selected = value === 'off' ? -1 : Number(value);
    try {
      for (let index = 0; index < list.length; index += 1) {
        const track = list[index];
        if (track) track.mode = index === selected ? 'showing' : 'disabled';
      }
    } catch {
      // A browser that hides text track modes simply leaves native captions off.
    }
  }, []);

  const trackOptions =
    tracks.length > 0
      ? tracks.map((track, index) => ({
          label: trackLabel(track, index),
          language: track.language,
        }))
      : detectedTracks;

  // Feature-detect the optional platform surfaces once, after mount.
  useEffect(() => {
    const videoPip =
      typeof document !== 'undefined' &&
      document.pictureInPictureEnabled === true &&
      typeof HTMLVideoElement !== 'undefined' &&
      typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function';
    setPipSupported(Boolean(videoPip));
    setFullscreenSupported(
      typeof document !== 'undefined' &&
        typeof HTMLElement !== 'undefined' &&
        typeof HTMLElement.prototype.requestFullscreen === 'function'
    );
    const mediaSession =
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator &&
      typeof MediaMetadata !== 'undefined';
    const native = isNativeShell();
    setNativeSupported(native);
    setBackgroundSupported(mediaSession || native);
  }, []);

  // Reset per attachment; FileViewer keys the renderer by id, this keeps a
  // reused instance honest too.
  useEffect(() => {
    setSourceUrl(url);
    setPhase('loading');
    setPlaying(false);
    playingRef.current = false;
    setPositionMs(0);
    positionRef.current = 0;
    setDurationMs(0);
    durationRef.current = 0;
    setBufferedFraction(0);
    setCompleted(false);
    setAudioOnly(false);
    audioOnlyRef.current = false;
    setActiveSubtitle(initialSubtitle(tracks));
    setDetectedTracks([]);
    resumeAppliedRef.current = false;
    resumeOnReloadRef.current = null;
    lastRefreshAtRef.current = Date.now();
    // `tracks` is fixed for one attachment and usually the module-level empty array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, url]);

  // Load the current source (initial, or a refreshed signed URL).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setPhase('loading');
    video.src = sourceUrl;
    video.playbackRate = speedRef.current;
    try {
      video.load();
    } catch {
      // A browser that refuses load reports it through the error event.
    }
  }, [sourceUrl]);

  useEffect(() => {
    applySubtitleMode(activeSubtitle);
  }, [activeSubtitle, sourceUrl, trackOptions.length, applySubtitleMode]);

  // Stop timers and playback on unmount.
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (video) video.pause();
    };
  }, []);

  // Remember the last position when the viewer closes.
  useEffect(() => {
    return () => {
      if (durationRef.current > 0 && positionRef.current > 0) {
        saveMediaPosition(id, positionRef.current, durationRef.current);
      }
      const player = nativeRef.current;
      nativeUnsubRef.current?.();
      nativeUnsubRef.current = null;
      if (player) player.stop();
      nativeRef.current = null;
    };
  }, [id]);

  const seekTo = useCallback((targetMs: number) => {
    const duration = durationRef.current;
    const next = Math.max(0, duration > 0 ? Math.min(targetMs, duration) : targetMs);
    positionRef.current = next;
    setPositionMs(next);
    if (nativeActiveRef.current && nativeRef.current) {
      nativeRef.current.seek(next / 1_000);
    } else {
      const video = videoRef.current;
      if (video) {
        try {
          video.currentTime = next / 1_000;
        } catch {
          // Before metadata a seek is ignored; the control follows the state.
        }
      }
    }
    syncMediaPositionState(next, duration);
  }, []);

  const seekBy = useCallback(
    (deltaMs: number) => {
      seekTo(positionRef.current + deltaMs);
    },
    [seekTo]
  );

  const flashSeek = useCallback((side: 'back' | 'forward') => {
    setSeekNotice((previous) => ({ side, key: (previous?.key ?? 0) + 1 }));
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setSeekNotice(null), SEEK_NOTICE_MS);
  }, []);

  const enterNativeAudio = useCallback(async (): Promise<boolean> => {
    try {
      const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
      const player = await chatAudioPlayer();
      if (!player) return false;
      let source = sourceUrl;
      if (!isNetworkUrl(source) && resolveUrlRef.current) {
        source = (await resolveUrlRef.current()) ?? source;
      }
      if (!isNetworkUrl(source)) return false;
      const refresh = async () => {
        const next = resolveUrlRef.current ? await resolveUrlRef.current() : null;
        return next && isNetworkUrl(next) ? next : null;
      };
      let loaded = false;
      try {
        loaded = await player.load([{ id, url: source, title: name }], refresh);
      } catch {
        loaded = false;
      }
      if (!loaded || !audioOnlyRef.current) {
        player.stop();
        return false;
      }
      nativeRef.current = player;
      nativeUnsubRef.current = player.subscribe(() => {
        const state = player.getState();
        if (!state.loaded) return;
        if (state.status === 'error') {
          playingRef.current = false;
          setPlaying(false);
          setPhase('failed');
          return;
        }
        if (state.status === 'idle') {
          playingRef.current = false;
          setPlaying(false);
          if (durationRef.current > 0) {
            saveMediaPosition(id, positionRef.current, durationRef.current);
            if (
              positionRef.current >= durationRef.current - 3_000 ||
              positionRef.current / durationRef.current >= 0.95
            ) {
              setCompleted(true);
            }
          }
          return;
        }
        const position = Math.max(0, state.position * 1_000);
        positionRef.current = position;
        setPositionMs(position);
        if (state.duration > 0) {
          const duration = state.duration * 1_000;
          durationRef.current = duration;
          setDurationMs(duration);
        }
        const nextPlaying = state.status === 'playing';
        playingRef.current = nextPlaying;
        setPlaying(nextPlaying);
        if (state.speed > 0) {
          const matched = SPEEDS.find((candidate) => Math.abs(candidate - state.speed) < 0.05);
          if (matched) {
            speedRef.current = matched;
            setSpeed(matched);
          }
        }
        if (nextPlaying && Date.now() - lastSavedRef.current > SAVE_INTERVAL_MS) {
          lastSavedRef.current = Date.now();
          saveMediaPosition(id, position, durationRef.current);
        }
      });
      if (positionRef.current > 0) player.seek(positionRef.current / 1_000);
      player.setSpeed(speedRef.current);
      try {
        await player.play();
      } catch {
        nativeUnsubRef.current?.();
        nativeUnsubRef.current = null;
        nativeRef.current = null;
        player.stop();
        return false;
      }
      const video = videoRef.current;
      nativeActiveRef.current = true;
      setNativeActive(true);
      if (video) video.pause();
      return true;
    } catch {
      return false;
    }
  }, [id, name, sourceUrl]);

  const exitNativeAudio = useCallback(() => {
    const player = nativeRef.current;
    if (player) {
      const state = player.getState();
      if (state.loaded && state.position > 0) {
        const position = state.position * 1_000;
        positionRef.current = position;
        setPositionMs(position);
        const video = videoRef.current;
        if (video) {
          try {
            video.currentTime = position / 1_000;
          } catch {
            // The video element can seek once metadata arrives.
          }
        }
      }
      nativeUnsubRef.current?.();
      nativeUnsubRef.current = null;
      player.stop();
      nativeRef.current = null;
    }
    nativeActiveRef.current = false;
    setNativeActive(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (nativeActiveRef.current && nativeRef.current) {
      const player = nativeRef.current;
      if (player.getState().status === 'playing') player.pause();
      else void player.play().catch(() => {});
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (video.ended) {
        try {
          video.currentTime = 0;
          positionRef.current = 0;
          setPositionMs(0);
        } catch {
          // Nothing to rewind before metadata.
        }
      }
      void video.play().catch(() => {
        // A rejected autoplay is the browser's policy, not a broken file.
      });
    } else {
      video.pause();
    }
  }, []);

  const chooseSpeed = useCallback((next: VideoSpeed) => {
    speedRef.current = next;
    setSpeed(next);
    if (nativeActiveRef.current && nativeRef.current) nativeRef.current.setSpeed(next);
    const video = videoRef.current;
    if (video) video.playbackRate = next;
  }, []);

  const toggleMuted = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const next = !video.muted;
    video.muted = next;
    setMuted(next);
  }, []);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video || typeof video.requestPictureInPicture !== 'function') return;
    try {
      if (
        pipActive ||
        (typeof document !== 'undefined' && document.pictureInPictureElement === video)
      ) {
        await document.exitPictureInPicture?.();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // A rejected PiP request leaves the video playing in place.
    }
  }, [pipActive]);

  const toggleFullscreen = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage || typeof stage.requestFullscreen !== 'function') return;
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement === stage) {
        await document.exitFullscreen?.();
      } else {
        await stage.requestFullscreen();
      }
    } catch {
      // Fullscreen can be refused by an embedding WebView; nothing else changes.
    }
  }, []);

  const refreshSource = useCallback(async (): Promise<boolean> => {
    if (refreshingRef.current || !resolveUrlRef.current) return false;
    if (!isNetworkUrl(sourceUrl)) return false;
    refreshingRef.current = true;
    try {
      const next = await resolveUrlRef.current();
      lastRefreshAtRef.current = Date.now();
      if (!next || next === sourceUrl) return false;
      resumeOnReloadRef.current = {
        timeMs: positionRef.current,
        playing: playingRef.current,
      };
      setSourceUrl(next);
      return true;
    } catch {
      return false;
    } finally {
      refreshingRef.current = false;
    }
  }, [sourceUrl]);

  const toggleAudioOnly = useCallback(() => {
    const next = !audioOnlyRef.current;
    audioOnlyRef.current = next;
    setAudioOnly(next);
    if (next) {
      if (nativeSupported) void enterNativeAudio();
    } else if (nativeActiveRef.current) {
      exitNativeAudio();
    }
  }, [enterNativeAudio, exitNativeAudio, nativeSupported]);

  // Refresh the signed URL while a long clip plays, and again when the page
  // wakes from a background-throttled timer.
  useEffect(() => {
    if (!playing || phase !== 'ready' || !isNetworkUrl(sourceUrl) || !resolveUrl) return;
    const timer = window.setInterval(() => {
      void refreshSource();
    }, URL_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [playing, phase, sourceUrl, resolveUrl, refreshSource]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefreshAtRef.current >= URL_STALE_MS) void refreshSource();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refreshSource]);

  // Picture-in-picture events.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setPipActive(true);
    const onLeave = () => setPipActive(false);
    video.addEventListener('enterpictureinpicture', onEnter);
    video.addEventListener('leavepictureinpicture', onLeave);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter);
      video.removeEventListener('leavepictureinpicture', onLeave);
    };
  }, []);

  // Fullscreen events.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Media Session: metadata plus the transport handlers (lock screen / OS controls).
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    if (typeof MediaMetadata === 'undefined') return;
    try {
      session.metadata = new MediaMetadata({ title: name });
    } catch {
      // A browser with a partial Media Session still gets the action handlers.
    }
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported actions throw in some browsers; the rest still work.
      }
    };
    set('play', () => togglePlay());
    set('pause', () => {
      if (nativeActiveRef.current && nativeRef.current) nativeRef.current.pause();
      else videoRef.current?.pause();
    });
    set('seekbackward', () => {
      seekBy(-SEEK_STEP_MS);
      flashSeek('back');
    });
    set('seekforward', () => {
      seekBy(SEEK_STEP_MS);
      flashSeek('forward');
    });
    set('seekto', (details) => {
      if (typeof details.seekTime === 'number') seekTo(details.seekTime * 1_000);
    });
    return () => {
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // Cleanup is best-effort; a detached session has nothing to clear.
      }
      for (const action of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'] as const) {
        set(action, null);
      }
    };
  }, [name, flashSeek, seekBy, seekTo, togglePlay]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    } catch {
      // Playback state is advisory.
    }
  }, [playing]);

  const previewUrl = useCallback(
    (timeMs: number) => captureVideoFrame(id, sourceUrl, timeMs),
    [id, sourceUrl]
  );

  const previews = !sourceUrl.startsWith('data:');

  function onLoadedMetadata(event: SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget;
    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1_000 : 0;
    durationRef.current = duration;
    setDurationMs(duration);
    video.playbackRate = speedRef.current;
    setPhase('ready');

    const list = video.textTracks;
    if (tracks.length === 0 && list && list.length > 0) {
      const nextTracks: Array<{ label: string; language: string }> = [];
      let showing = -1;
      for (let index = 0; index < list.length; index += 1) {
        const track = list[index];
        nextTracks.push({
          label: trackLabel(track, index),
          language: track?.language ?? '',
        });
        if (track?.mode === 'showing' && showing < 0) showing = index;
      }
      setDetectedTracks(nextTracks);
      if (showing >= 0 && activeSubtitle === 'off') setActiveSubtitle(String(showing));
    }
    applySubtitleMode(activeSubtitle);

    const reload = resumeOnReloadRef.current;
    if (reload) {
      resumeOnReloadRef.current = null;
      try {
        video.currentTime = reload.timeMs / 1_000;
      } catch {
        // Keep the start position when seeking is not ready yet.
      }
      positionRef.current = reload.timeMs;
      setPositionMs(reload.timeMs);
      if (reload.playing) {
        void video.play().catch(() => {
          // Recovery still leaves the clip paused at the same position.
        });
      }
      return;
    }
    if (resumeAppliedRef.current) return;
    resumeAppliedRef.current = true;
    const saved = readMediaProgress(id);
    setCompleted(saved?.completed === true);
    const resume = resumePositionMs(saved, duration);
    if (resume > 0) {
      try {
        video.currentTime = resume / 1_000;
      } catch {
        // Before metadata a seek is ignored; the control follows state.
      }
      positionRef.current = resume;
      setPositionMs(resume);
    }
  }

  function updateBuffered(video: HTMLVideoElement) {
    try {
      const ranges = video.buffered;
      if (ranges && ranges.length > 0 && video.duration > 0) {
        const end = ranges.end(ranges.length - 1);
        if (Number.isFinite(end)) {
          setBufferedFraction(Math.min(1, Math.max(0, end / video.duration)));
        }
      }
    } catch {
      // Buffered ranges can throw before metadata; the bar then shows progress only.
    }
  }

  function onTimeUpdate(event: SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget;
    const position = Number.isFinite(video.currentTime) ? video.currentTime * 1_000 : 0;
    positionRef.current = position;
    setPositionMs(position);
    updateBuffered(video);
    syncMediaPositionState(position, durationRef.current);
    if (playingRef.current && Date.now() - lastSavedRef.current > SAVE_INTERVAL_MS) {
      lastSavedRef.current = Date.now();
      saveMediaPosition(id, position, durationRef.current);
    }
  }

  function onPlay() {
    playingRef.current = true;
    setPlaying(true);
    if (completed) {
      setCompleted(false);
      saveMediaPosition(id, positionRef.current, durationRef.current);
    }
  }

  function onPause() {
    if (nativeActiveRef.current) return;
    playingRef.current = false;
    setPlaying(false);
    if (durationRef.current > 0) {
      saveMediaPosition(id, positionRef.current, durationRef.current);
    }
  }

  function onEnded() {
    playingRef.current = false;
    setPlaying(false);
    setNativeActive(false);
    nativeActiveRef.current = false;
    const duration = durationRef.current;
    positionRef.current = duration;
    setPositionMs(duration);
    const saved = saveMediaPosition(id, duration, duration);
    setCompleted(saved.completed);
  }

  function handleMediaError() {
    if (recoveryRef.current) return;
    if (resolveUrlRef.current && isNetworkUrl(sourceUrl)) {
      recoveryRef.current = true;
      void refreshSource().then((recovered) => {
        recoveryRef.current = false;
        if (recovered) return;
        setPhase('failed');
        setPlaying(false);
        onErrorRef.current?.();
      });
      return;
    }
    setPhase('failed');
    setPlaying(false);
    onErrorRef.current?.();
  }

  function onStageClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (Date.now() - lastTouchAtRef.current < 500) return;
    if ((event.target as HTMLElement).closest('button')) return;
    togglePlay();
  }

  function onStageDoubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const width = rect.width || 1;
    const fraction = (event.clientX - rect.left) / width;
    if (fraction <= 0.3) {
      seekBy(-SEEK_STEP_MS);
      flashSeek('back');
    } else if (fraction >= 0.7) {
      seekBy(SEEK_STEP_MS);
      flashSeek('forward');
    }
  }

  function onStageTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('button')) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    lastTouchAtRef.current = Date.now();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const width = rect.width || 1;
    const fraction = (touch.clientX - rect.left) / width;
    const side: 'back' | 'forward' | null =
      fraction <= 0.3 ? 'back' : fraction >= 0.7 ? 'forward' : null;

    if (side) {
      const now = Date.now();
      const last = lastTapRef.current;
      if (last && last.side === side && now - last.at <= DOUBLE_TAP_MS) {
        lastTapRef.current = null;
        if (tapTimerRef.current) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        seekBy(side === 'back' ? -SEEK_STEP_MS : SEEK_STEP_MS);
        flashSeek(side);
        return;
      }
      lastTapRef.current = { at: now, side };
    }

    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      togglePlay();
    }, DOUBLE_TAP_MS);
  }

  const activeNotice =
    seekNotice === null
      ? null
      : seekNotice.side === 'back'
        ? FILE_VIEWER_COPY.backTen
        : FILE_VIEWER_COPY.forwardTen;

  return (
    <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-2 p-2">
      <div
        ref={stageRef}
        data-video-stage=""
        onClick={onStageClick}
        onDoubleClick={onStageDoubleClick}
        onTouchEnd={onStageTouchEnd}
        className="relative flex min-h-0 w-full max-w-4xl flex-1 items-center justify-center overflow-hidden rounded-lg bg-black"
      >
        <video
          ref={videoRef}
          playsInline
          preload="metadata"
          aria-label={name}
          className={
            audioOnly
              ? 'pointer-events-none absolute h-px w-px opacity-0'
              : `max-h-full max-w-full rounded-lg bg-black ${playing ? 'cursor-pointer' : ''}`
          }
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onProgress={(event) => updateBuffered(event.currentTarget)}
          onPlay={onPlay}
          onPause={onPause}
          onEnded={onEnded}
          onPlaying={() => setPhase('ready')}
          onWaiting={() => {
            if (phase === 'ready') setPhase('loading');
          }}
          onCanPlay={() => setPhase('ready')}
          onError={handleMediaError}
          onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
        >
          {tracks.map((track, index) => (
            <track
              key={`${track.src}-${index}`}
              kind="captions"
              src={track.src}
              srcLang={track.language || 'und'}
              label={trackLabel(track, index)}
              default={track.default}
            />
          ))}
        </video>

        {audioOnly ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary/20 via-background/80 to-background p-4 text-center">
            <AudioLines size={34} className="text-primary" aria-hidden="true" />
            <span className="max-w-full truncate text-sm font-bold text-foreground">{name}</span>
            <span className="text-[11px] text-muted-foreground">{FILE_VIEWER_COPY.audioOnly}</span>
          </div>
        ) : null}

        {phase === 'loading' ? (
          <span
            className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center"
            role="status"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {FILE_VIEWER_COPY.loading}
            </span>
          </span>
        ) : null}

        {phase === 'failed' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-4 text-center text-xs text-muted-foreground">
            <p>{FILE_VIEWER_COPY.unreadable}</p>
            <button
              type="button"
              onClick={() => {
                setPhase('loading');
                void refreshSource().then((recovered) => {
                  if (recovered) return;
                  const video = videoRef.current;
                  if (video && isNetworkUrl(sourceUrl)) {
                    video.src = sourceUrl;
                    video.load();
                  } else {
                    onErrorRef.current?.();
                  }
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1 text-xs text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <RefreshCw size={12} aria-hidden="true" />
              {FILE_VIEWER_COPY.retry}
            </button>
          </div>
        ) : null}

        {phase === 'ready' && !playing && !audioOnly ? (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={`${FILE_VIEWER_COPY.play} ${name}`}
            className="absolute grid size-14 place-items-center rounded-full bg-black/60 text-white shadow-lg hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Play size={24} className="translate-x-0.5" aria-hidden="true" />
          </button>
        ) : null}

        {completed ? (
          <span className="pointer-events-none absolute start-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[10px] text-white">
            <CheckCircle2 size={11} aria-hidden="true" />
            {FILE_VIEWER_COPY.videoCompleted}
          </span>
        ) : null}

        {seekNotice ? (
          <span
            key={seekNotice.key}
            role="status"
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-black/75 px-3 py-1.5 text-xs text-white ${
              seekNotice.side === 'back' ? 'start-4' : 'end-4'
            }`}
          >
            {activeNotice}
          </span>
        ) : null}
      </div>

      <div className="w-full max-w-4xl rounded-xl border border-border/60 bg-card/80 px-3 pb-2 pt-1">
        <VideoTimeline
          durationMs={durationMs}
          positionMs={positionMs}
          bufferedFraction={bufferedFraction}
          disabled={phase !== 'ready'}
          previews={previews}
          previewUrl={previewUrl}
          onSeek={seekTo}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? FILE_VIEWER_COPY.pause : FILE_VIEWER_COPY.play}
            disabled={phase === 'failed'}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40"
          >
            {playing ? (
              <Pause size={16} aria-hidden="true" />
            ) : (
              <Play size={16} className="translate-x-0.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              seekBy(-SEEK_STEP_MS);
              flashSeek('back');
            }}
            aria-label={FILE_VIEWER_COPY.backTen}
            title={FILE_VIEWER_COPY.backTen}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RotateCcw size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              seekBy(SEEK_STEP_MS);
              flashSeek('forward');
            }}
            aria-label={FILE_VIEWER_COPY.forwardTen}
            title={FILE_VIEWER_COPY.forwardTen}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RotateCw size={15} aria-hidden="true" />
          </button>

          <span
            className="font-digits shrink-0 text-[11px] tabular-nums text-muted-foreground"
            dir="ltr"
          >
            {clock(positionMs)} / {clock(durationMs)}
          </span>

          <span className="min-w-0 flex-1" />

          <button
            type="button"
            onClick={toggleMuted}
            aria-label={muted ? FILE_VIEWER_COPY.unmute : FILE_VIEWER_COPY.mute}
            aria-pressed={muted}
            title={muted ? FILE_VIEWER_COPY.unmute : FILE_VIEWER_COPY.mute}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {muted ? (
              <VolumeX size={15} aria-hidden="true" />
            ) : (
              <Volume2 size={15} aria-hidden="true" />
            )}
          </button>

          <select
            aria-label={FILE_VIEWER_COPY.speed}
            title={FILE_VIEWER_COPY.speed}
            value={String(speed)}
            onChange={(event) => chooseSpeed(Number(event.target.value) as VideoSpeed)}
            className="font-digits h-8 rounded-lg border border-border/60 bg-background px-1.5 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {SPEEDS.map((value) => (
              <option key={value} value={String(value)}>
                {value}x
              </option>
            ))}
          </select>

          {trackOptions.length > 0 ? (
            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Captions size={14} aria-hidden="true" />
              <select
                aria-label={FILE_VIEWER_COPY.captions}
                title={FILE_VIEWER_COPY.captions}
                value={activeSubtitle}
                onChange={(event) => setActiveSubtitle(event.target.value)}
                className="h-8 max-w-28 rounded-lg border border-border/60 bg-background px-1.5 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <option value="off">{FILE_VIEWER_COPY.captionsOff}</option>
                {trackOptions.map((track, index) => (
                  <option key={`${track.label}-${index}`} value={String(index)}>
                    {track.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {pipSupported ? (
            <button
              type="button"
              onClick={() => void togglePip()}
              aria-label={
                pipActive
                  ? FILE_VIEWER_COPY.exitPictureInPicture
                  : FILE_VIEWER_COPY.pictureInPicture
              }
              aria-pressed={pipActive}
              title={
                pipActive
                  ? FILE_VIEWER_COPY.exitPictureInPicture
                  : FILE_VIEWER_COPY.pictureInPicture
              }
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <PictureInPicture2 size={15} aria-hidden="true" />
            </button>
          ) : null}

          {backgroundSupported ? (
            <button
              type="button"
              onClick={toggleAudioOnly}
              aria-label={FILE_VIEWER_COPY.audioOnly}
              aria-pressed={audioOnly}
              title={FILE_VIEWER_COPY.audioOnly}
              className={`grid size-8 shrink-0 place-items-center rounded-full hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                audioOnly ? 'bg-accent text-foreground' : 'text-muted-foreground'
              }`}
            >
              <AudioLines size={15} aria-hidden="true" />
            </button>
          ) : null}

          {fullscreenSupported ? (
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={
                fullscreen ? FILE_VIEWER_COPY.exitFullscreen : FILE_VIEWER_COPY.fullscreen
              }
              aria-pressed={fullscreen}
              title={fullscreen ? FILE_VIEWER_COPY.exitFullscreen : FILE_VIEWER_COPY.fullscreen}
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {fullscreen ? (
                <Minimize size={15} aria-hidden="true" />
              ) : (
                <Maximize size={15} aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
