'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  audioFocusOwner,
  claimAudioFocus,
  onAudioFocusLost,
  releaseAudioFocus,
} from '@/frontend/shared/audio-focus';
import {
  cachedPeaks,
  decodeChatAudio,
  fromWirePeaks,
  rememberPeaks,
} from '@/frontend/shared/chat-audio/peaks';
import type {
  ChatAudioPlayer as NativeChatAudioPlayer,
  ChatAudioState as NativeChatAudioState,
} from '@/frontend/shared/chat-audio/player';
import { CHAT_VOICE_NOTE_SAMPLE_RATE } from '@/shared/contracts/chat-audio';
import type { ChatAttachment } from '@/shared/contracts/chat';
import {
  readMediaProgress,
  resumePositionMs,
  saveMediaPosition,
} from '@/frontend/shared/media-progress';

/**
 * One chat clip, one player, every surface.
 *
 * The player lives beside the root layout rather than in a bubble, so a
 * client-side navigation swaps the page under the sound and nothing about it
 * changes — the same shape the recitation has (ADR-0085). The bubble and the
 * floating bar are two views of this one value.
 *
 * The browser's `<audio>` element is created on the first press and never
 * mounted in React's tree, so a row that scrolls away, an assistant sheet that
 * closes, or a route change cannot take the clip with it. In the Android shell
 * the media3 service is the player instead, and this provider is the page's
 * handle on it (ADR-0247).
 *
 * Metadata (not position) is kept in `sessionStorage` for one reason: after a
 * WebView reload the native service is still playing, and the float needs to
 * know which conversation and line the clip came from to take the member back.
 * A browser has no such service, so it forgets the clip entirely.
 */

export const CHAT_AUDIO_SPEEDS = [1, 1.5, 2] as const;

export type ChatAudioKind = 'voice' | 'audio';

export interface ChatAudioTrack {
  readonly attachment: ChatAttachment;
  readonly conversationId: string;
  readonly messageId: string;
  readonly threadTitle: string;
  readonly kind: ChatAudioKind;
  readonly mine: boolean;
  /**
   * Where a queued note's bytes are. A sent clip resolves its signed URL from
   * the server; a note still on the device hands over its blob URL here.
   */
  readonly resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}

export type ChatAudioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface ChatAudioPlayback {
  readonly track: ChatAudioTrack | null;
  readonly status: ChatAudioStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly speed: number;
  readonly peaks: readonly number[];
  /** Armed sleep timer, in minutes; null when off. */
  readonly sleepTimerMinutes: number | null;
  /**
   * True while the clip's own bubble is on screen. The floating bar steps
   * aside there: the inline player is the control the member can see.
   */
  readonly bubbleVisible: boolean;
  play(track: ChatAudioTrack): Promise<void>;
  toggle(): void;
  seek(positionMs: number): void;
  setSpeed(speed: number): void;
  setSleepTimer(minutes: number | null): void;
  stop(): void;
  /** The active bubble announces itself; the returned function unregisters it. */
  registerBubble(attachmentId: string, element: HTMLElement | null): () => void;
}

interface PlaybackState {
  status: ChatAudioStatus;
  positionMs: number;
  durationMs: number;
  speed: number;
  peaks: number[];
}

const INITIAL: PlaybackState = {
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  speed: 1,
  peaks: [],
};

const META_KEY = 'roy.chat-audio.track';

/** How long a native start may stay silent before the cached clip plays in-page. */
const NATIVE_START_TIMEOUT_MS = 4_000;

interface NativeStartAttempt {
  readonly at: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly fallback: () => void;
}

const DETACHED: ChatAudioPlayback = {
  track: null,
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  speed: 1,
  peaks: [],
  sleepTimerMinutes: null,
  bubbleVisible: false,
  play: async () => {},
  toggle: () => {},
  seek: () => {},
  setSpeed: () => {},
  setSleepTimer: () => {},
  stop: () => {},
  registerBubble: () => () => {},
};

const ChatAudioContext = createContext<ChatAudioPlayback | null>(null);

/**
 * A bubble rendered without the shell — a preview, a unit test — simply has no
 * sound to offer. The root layout always provides the real one, so this is a
 * floor, not a second implementation.
 */
export function useChatAudio(): ChatAudioPlayback {
  return useContext(ChatAudioContext) ?? DETACHED;
}

/** A WAV's length from its size, before anything has decoded it. */
export function estimatedAudioDurationMs(attachment: ChatAttachment): number {
  if (!attachment.mimeType.toLowerCase().includes('wav')) return 0;
  return (attachment.byteSize / (CHAT_VOICE_NOTE_SAMPLE_RATE * 2)) * 1_000;
}

export function ChatAudioProvider({ children }: { children: ReactNode }) {
  const [track, setTrackState] = useState<ChatAudioTrack | null>(null);
  const trackRef = useRef<ChatAudioTrack | null>(null);
  const [playback, setPlaybackState] = useState<PlaybackState>(INITIAL);
  const playbackRef = useRef<PlaybackState>(INITIAL);
  const [bubbleVisible, setBubbleVisible] = useState(false);
  const [bubbleElement, setBubbleElement] = useState<HTMLElement | null>(null);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const sleepTimerRef = useRef<number | null>(null);
  const pendingStartRef = useRef(0);
  const lastSavedRef = useRef(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const nativeRef = useRef<NativeChatAudioPlayer | null>(null);
  const nativeOff = useRef<(() => void) | null>(null);
  const nativeAttemptRef = useRef<NativeStartAttempt | null>(null);
  const engineRef = useRef<'none' | 'starting' | 'browser' | 'native'>('none');
  /** Which clip the element's events belong to; a late pause is not the new one. */
  const audioId = useRef<string | null>(null);
  /** Every async start carries its generation; a newer press wins. */
  const generation = useRef(0);
  /** The mount is waiting for the native service's first real state. */
  const reattaching = useRef(false);
  const finishRef = useRef<() => void>(() => {});

  const commit = useCallback((next: PlaybackState) => {
    playbackRef.current = next;
    setPlaybackState(next);
  }, []);

  const setTrack = useCallback((next: ChatAudioTrack | null) => {
    trackRef.current = next;
    setTrackState(next);
  }, []);

  const failPlayback = useCallback(() => {
    // A failed clip is not holding the sound: release focus so the recitation's
    // controls and its float are not hidden behind a dead chat track.
    releaseAudioFocus('chat');
    commit({ ...playbackRef.current, status: 'error' });
  }, [commit]);

  const clearNativeAttempt = useCallback(() => {
    const attempt = nativeAttemptRef.current;
    if (!attempt) return;
    nativeAttemptRef.current = null;
    clearTimeout(attempt.timer);
  }, []);

  const clearLocal = useCallback(() => {
    clearNativeAttempt();
    generation.current += 1;
    engineRef.current = 'none';
    audioId.current = null;
    setTrack(null);
    commit(INITIAL);
    setBubbleVisible(false);
    releaseAudioFocus('chat');
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.removeItem(META_KEY);
      } catch {
        // A private window may refuse the store; there is nothing to clear then.
      }
    }
  }, [clearNativeAttempt, commit, setTrack]);

  const stop = useCallback(() => {
    const active = trackRef.current;
    const state = playbackRef.current;
    if (
      active &&
      state.durationMs > 0 &&
      state.positionMs > 0 &&
      state.status !== 'error' &&
      state.status !== 'loading'
    ) {
      saveMediaPosition(active.attachment.id, state.positionMs, state.durationMs);
    }
    engineRef.current = 'none';
    audioId.current = null;
    audioRef.current?.pause();
    nativeRef.current?.stop();
    clearLocal();
  }, [clearLocal]);

  finishRef.current = clearLocal;

  /** The browser's element, made once and kept outside React's tree. */
  const element = useCallback((): HTMLAudioElement => {
    const existing = audioRef.current;
    if (existing) return existing;

    const audio = new Audio();
    audio.preload = 'metadata';

    audio.addEventListener('timeupdate', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      const total =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration * 1_000
          : playbackRef.current.durationMs;
      const position = audio.currentTime * 1_000;
      commit({
        ...playbackRef.current,
        positionMs: position,
        durationMs: total,
      });
      if (
        total > 0 &&
        position > 0 &&
        Date.now() - lastSavedRef.current > 2_000 &&
        trackRef.current
      ) {
        lastSavedRef.current = Date.now();
        saveMediaPosition(trackRef.current.attachment.id, position, total);
      }
    });
    audio.addEventListener('loadedmetadata', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        commit({ ...playbackRef.current, durationMs: audio.duration * 1_000 });
      }
      const resume = pendingStartRef.current;
      if (resume > 0) {
        pendingStartRef.current = 0;
        try {
          audio.currentTime = resume / 1_000;
        } catch {
          // A browser that refuses the early seek starts at the beginning.
        }
        commit({ ...playbackRef.current, positionMs: resume });
      }
    });
    audio.addEventListener('play', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      commit({ ...playbackRef.current, status: 'playing' });
      claimAudioFocus('chat');
    });
    audio.addEventListener('pause', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      if (audio.ended) return;
      commit({ ...playbackRef.current, status: 'paused' });
    });
    audio.addEventListener('ended', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      const duration = playbackRef.current.durationMs;
      if (duration > 0) saveMediaPosition(trackRef.current.attachment.id, duration, duration);
      finishRef.current();
    });
    audio.addEventListener('error', () => {
      if (!trackRef.current || audioId.current !== trackRef.current.attachment.id) return;
      releaseAudioFocus('chat');
      commit({ ...playbackRef.current, status: 'error' });
    });

    audioRef.current = audio;
    return audio;
  }, [commit]);

  const ensurePeaks = useCallback(
    (source: string, id: string, at: number): void => {
      const known = cachedPeaks(id);
      if (known) {
        commit({ ...playbackRef.current, peaks: known });
        return;
      }
      void decodeChatAudio(source).then((decoded) => {
        if (!decoded) return;
        rememberPeaks(id, decoded.peaks);
        if (at !== generation.current) return;
        if (trackRef.current?.attachment.id !== id) return;
        commit({
          ...playbackRef.current,
          peaks: decoded.peaks,
          durationMs:
            playbackRef.current.durationMs > 0
              ? playbackRef.current.durationMs
              : decoded.durationMs,
        });
      });
    },
    [commit]
  );

  const applyNative = useCallback(
    (state: NativeChatAudioState): void => {
      let engine = engineRef.current;
      let active = trackRef.current;

      // After a reload the service's own `sync()` may answer after this effect
      // mounts. The stored metadata is what proves the clip is ours; a viewer
      // clip has none and never becomes a chat float.
      if (!active && reattaching.current) {
        // The controller's first answer may still be the idle record from before
        // its `sync()` lands; wait for a loaded one rather than giving up.
        if (!state.loaded || !state.id) return;
        const restored = readMeta();
        if (!restored || restored.attachment.id !== state.id) {
          reattaching.current = false;
          return;
        }
        setTrack(restored);
        active = restored;
        engineRef.current = 'native';
        engine = 'native';
        reattaching.current = false;
      }

      // The page's element is the player, or nothing is being started: the
      // service belongs to another surface (the viewer) and is not ours to clear.
      if (engine === 'none' || engine === 'browser') return;
      if (!state.loaded || !state.id) {
        if (engine === 'native') clearLocal();
        return;
      }
      if (!active || active.attachment.id !== state.id) {
        if (engine === 'native') clearLocal();
        return;
      }
      // The media3 service reports the end of a clip as idle with the item
      // still loaded. That is this player's end, not a pause at the last frame:
      // stop the service so the notification goes with the float, and ignore the
      // idle event the stop itself emits.
      if (state.status === 'idle') {
        if (engine === 'native') {
          const durationMs =
            state.duration > 0 ? state.duration * 1_000 : playbackRef.current.durationMs;
          const positionMs = state.position * 1_000;
          if (durationMs > 0 && positionMs > 0) {
            saveMediaPosition(active.attachment.id, positionMs, durationMs);
          }
          engineRef.current = 'none';
          nativeRef.current?.stop();
          clearLocal();
        }
        return;
      }

      const attempt = nativeAttemptRef.current;
      if (attempt?.at === generation.current) {
        if (state.status === 'playing') clearNativeAttempt();
        if (state.status === 'error') {
          // The service accepted the load but the signed stream could not play
          // (offline cache, blocked storage host); a cached blob still can.
          nativeAttemptRef.current = null;
          clearTimeout(attempt.timer);
          attempt.fallback();
          return;
        }
      }
      if (engine === 'starting') engineRef.current = 'native';
      audioId.current = null;
      const durationMs =
        state.duration > 0 ? state.duration * 1_000 : playbackRef.current.durationMs;
      const positionMs = state.position * 1_000;
      commit({
        status: state.status,
        positionMs,
        durationMs,
        speed: state.speed,
        peaks: playbackRef.current.peaks,
      });
      if (state.status === 'error') releaseAudioFocus('chat');
      if (
        state.status === 'playing' &&
        durationMs > 0 &&
        positionMs > 0 &&
        Date.now() - lastSavedRef.current > 2_000
      ) {
        lastSavedRef.current = Date.now();
        saveMediaPosition(active.attachment.id, positionMs, durationMs);
      }
      if (state.status === 'playing') claimAudioFocus('chat');
    },
    [clearLocal, clearNativeAttempt, commit, setTrack]
  );

  const attachNative = useCallback(
    (controller: NativeChatAudioPlayer) => {
      nativeRef.current = controller;
      if (nativeOff.current) return;
      nativeOff.current = controller.subscribe(() => applyNative(controller.getState()));
    },
    [applyNative]
  );

  // A reload keeps the native service alive; the page reattaches to it. The
  // browser has no such service and stays forgotten.
  useEffect(() => {
    if (!isNativeShell()) return;
    let live = true;
    void (async () => {
      try {
        const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
        const controller = await chatAudioPlayer();
        if (!live || !controller) return;
        // A press already started a clip while the service was connecting; that
        // start is the current owner, not a clip to reattach. Still attach the
        // subscription so the page hears the service it is already using (and so
        // a StrictMode re-run leaves one listener, not none).
        attachNative(controller);
        if (engineRef.current !== 'none' || trackRef.current !== null) return;
        // The controller's first `state()` read can land after this effect. Stay
        // open to its first loaded answer instead of reading an idle snapshot
        // once and forgetting the clip that is still playing.
        reattaching.current = true;
        applyNative(controller.getState());
      } catch {
        // No service: the browser element below is the whole player.
      }
    })();
    return () => {
      live = false;
      reattaching.current = false;
      nativeOff.current?.();
      nativeOff.current = null;
    };
  }, [applyNative, attachNative]);

  // Losing the sound to the recitation is a pause, not an unload: the clip
  // stays where it was so the member can pick it up after the sura.
  useEffect(
    () =>
      onAudioFocusLost('chat', () => {
        if (engineRef.current === 'native') nativeRef.current?.pause();
        else audioRef.current?.pause();
      }),
    []
  );

  const resume = useCallback(async (): Promise<void> => {
    if (!trackRef.current) return;
    if (engineRef.current !== 'native' && engineRef.current !== 'browser') return;
    claimAudioFocus('chat');
    if (engineRef.current === 'native') {
      try {
        await nativeRef.current?.play();
      } catch {
        if (!trackRef.current) return;
        failPlayback();
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    try {
      await audio.play();
    } catch {
      if (!trackRef.current) return;
      failPlayback();
    }
  }, [failPlayback]);

  const play = useCallback(
    async (next: ChatAudioTrack): Promise<void> => {
      if (trackRef.current?.attachment.id === next.attachment.id) {
        if (playbackRef.current.status === 'loading') return;
        if (playbackRef.current.status === 'playing') return;
        if (playbackRef.current.status === 'error') {
          // A failed start retries from the beginning rather than pressing play
          // on an element that has no source.
          clearLocal();
        } else {
          await resume();
          return;
        }
      }

      const at = (generation.current += 1);
      reattaching.current = false;
      const previous = trackRef.current;
      const previousState = playbackRef.current;
      if (
        previous &&
        previous.attachment.id !== next.attachment.id &&
        previousState.durationMs > 0 &&
        previousState.positionMs > 0 &&
        previousState.status !== 'error' &&
        previousState.status !== 'loading'
      ) {
        saveMediaPosition(
          previous.attachment.id,
          previousState.positionMs,
          previousState.durationMs
        );
      }
      const saved = readMediaProgress(next.attachment.id);
      const resumeMs = resumePositionMs(saved, saved?.durationMs ?? 0);
      pendingStartRef.current = resumeMs;
      // Silence the old engine without ending the service: if the new clip is
      // native, `load` replaces the queue in one step; if it is not, the
      // fallback below stops the service deliberately.
      engineRef.current = 'starting';
      audioId.current = null;
      audioRef.current?.pause();
      nativeRef.current?.pause();

      setTrack(next);
      writeMeta(next);
      claimAudioFocus('chat');
      const stored = fromWirePeaks(next.attachment.peaks);
      const known = cachedPeaks(next.attachment.id) ?? (stored.length > 0 ? stored : []);
      if (stored.length > 0) rememberPeaks(next.attachment.id, stored);
      const savedDuration = saved?.durationMs ?? 0;
      const initialDuration =
        savedDuration > 0 ? savedDuration : estimatedAudioDurationMs(next.attachment);
      commit({
        status: 'loading',
        positionMs: resumeMs,
        durationMs: initialDuration,
        speed: playbackRef.current.speed > 0 ? playbackRef.current.speed : 1,
        peaks: known,
      });

      let controller: NativeChatAudioPlayer | null = null;
      if (isNativeShell()) {
        try {
          const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
          controller = await chatAudioPlayer();
        } catch {
          controller = null;
        }
      }
      if (at !== generation.current) return;
      if (controller) attachNative(controller);

      const startBrowser = async (fallbackUrl: string | null): Promise<void> => {
        let source: string | null;
        try {
          source = next.resolveUrl ? await next.resolveUrl(next.attachment) : null;
        } catch {
          source = null;
        }
        if (!source) {
          try {
            source =
              fallbackUrl ??
              (await attachmentUrlFor(next.conversationId, next.attachment.id))?.url ??
              null;
          } catch {
            source = null;
          }
        }
        if (at !== generation.current) return;
        if (!source) {
          engineRef.current = 'none';
          failPlayback();
          return;
        }
        const audio = element();
        audioId.current = next.attachment.id;
        audio.src = source;
        audio.playbackRate = playbackRef.current.speed;
        engineRef.current = 'browser';
        if (audioFocusOwner() !== 'chat') {
          commit({ ...playbackRef.current, status: 'paused' });
          return;
        }
        try {
          await audio.play();
        } catch {
          if (at !== generation.current) return;
          engineRef.current = 'none';
          failPlayback();
          return;
        }
        void ensurePeaks(source, next.attachment.id, at);
      };

      let signedFallbackUrl: string | null = null;
      if (controller) {
        // The service lives in another process, so a queued note's blob cannot
        // cross to it. A sent clip asks the server for a fresh signed URL, which
        // is the only thing the service is ever given (ADR-0246).
        const signed = await attachmentUrlFor(next.conversationId, next.attachment.id);
        if (at !== generation.current) return;
        if (signed) {
          signedFallbackUrl = signed.url;
          const refreshUrl = async () =>
            (await attachmentUrlFor(next.conversationId, next.attachment.id))?.url ?? null;
          let loaded: boolean;
          try {
            loaded = await controller.load(
              [{ id: next.attachment.id, url: signed.url, title: next.attachment.fileName }],
              refreshUrl
            );
          } catch {
            loaded = false;
          }
          if (at !== generation.current) return;
          if (loaded) {
            engineRef.current = 'native';
            if (playbackRef.current.speed !== 1) {
              controller.setSpeed(playbackRef.current.speed);
            }
            if (pendingStartRef.current > 0) {
              controller.seek(pendingStartRef.current / 1_000);
              pendingStartRef.current = 0;
            }
            if (audioFocusOwner() !== 'chat') {
              // The recitation started while this clip was loading; it keeps the
              // sound, and this one waits paused with its place ready.
              commit({ ...playbackRef.current, status: 'paused' });
              return;
            }
            const fallback = () => {
              if (at !== generation.current || engineRef.current !== 'native') return;
              engineRef.current = 'browser';
              nativeRef.current?.stop();
              void startBrowser(signed.url);
            };
            let attempt: NativeStartAttempt | null = null;
            attempt = {
              at,
              fallback,
              timer: setTimeout(() => {
                if (nativeAttemptRef.current !== attempt) return;
                nativeAttemptRef.current = null;
                fallback();
              }, NATIVE_START_TIMEOUT_MS),
            };
            nativeAttemptRef.current = attempt;
            try {
              await controller.play();
              if (at !== generation.current) {
                clearNativeAttempt();
                return;
              }
              void ensurePeaks(signed.url, next.attachment.id, at);
              return;
            } catch {
              clearNativeAttempt();
              if (at !== generation.current) return;
              // The service refused the start; the page can still play a blob.
            }
          }
        }
        engineRef.current = 'browser';
        controller.stop();
      }

      await startBrowser(signedFallbackUrl);
    },
    [
      attachNative,
      clearLocal,
      clearNativeAttempt,
      commit,
      element,
      ensurePeaks,
      failPlayback,
      resume,
      setTrack,
    ]
  );

  const toggle = useCallback(() => {
    const active = trackRef.current;
    if (!active) return;
    if (playbackRef.current.status === 'loading') return;
    if (playbackRef.current.status === 'error') {
      void play(active);
      return;
    }
    if (playbackRef.current.status === 'playing') {
      if (engineRef.current === 'native') nativeRef.current?.pause();
      else audioRef.current?.pause();
      return;
    }
    void resume();
  }, [play, resume]);

  const seek = useCallback(
    (positionMs: number) => {
      if (!trackRef.current) return;
      const duration = playbackRef.current.durationMs;
      const next = Math.max(0, duration > 0 ? Math.min(positionMs, duration) : positionMs);
      commit({ ...playbackRef.current, positionMs: next });
      if (duration > 0) {
        lastSavedRef.current = Date.now();
        saveMediaPosition(trackRef.current.attachment.id, next, duration);
      }
      if (engineRef.current === 'native') nativeRef.current?.seek(next / 1_000);
      else if (engineRef.current === 'browser' && audioRef.current) {
        audioRef.current.currentTime = next / 1_000;
      }
    },
    [commit]
  );

  const setSpeed = useCallback(
    (speed: number) => {
      commit({ ...playbackRef.current, speed });
      if (engineRef.current === 'native') nativeRef.current?.setSpeed(speed);
      else if (audioRef.current) audioRef.current.playbackRate = speed;
    },
    [commit]
  );

  const registerBubble = useCallback(
    (_attachmentId: string, node: HTMLElement | null): (() => void) => {
      if (!node) return () => {};
      setBubbleElement(node);
      return () => {
        setBubbleElement((current) => (current === node ? null : current));
      };
    },
    []
  );

  useEffect(() => {
    if (!bubbleElement || typeof IntersectionObserver === 'undefined') {
      setBubbleVisible(false);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      setBubbleVisible(Boolean(entries[0]?.isIntersecting));
    });
    observer.observe(bubbleElement);
    return () => observer.disconnect();
  }, [bubbleElement]);

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (sleepTimerRef.current) {
      window.clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    setSleepTimerMinutes(minutes);
    if (minutes === null || minutes <= 0) return;
    sleepTimerRef.current = window.setTimeout(() => {
      sleepTimerRef.current = null;
      setSleepTimerMinutes(null);
      if (engineRef.current === 'native') nativeRef.current?.pause();
      else audioRef.current?.pause();
    }, minutes * 60_000);
  }, []);

  useEffect(
    () => () => {
      if (sleepTimerRef.current) window.clearTimeout(sleepTimerRef.current);
    },
    []
  );

  // The page-level player owns the system's media controls while it holds a clip.
  useEffect(() => {
    if (!track) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    if (typeof MediaMetadata !== 'undefined') {
      try {
        session.metadata = new MediaMetadata({
          title: track.attachment.fileName,
          album: track.threadTitle || undefined,
        });
      } catch {
        // Metadata is cosmetic; handlers below still work.
      }
    }
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // An action this browser does not know is not an error.
      }
    };
    set('play', () => void play(track));
    set('pause', () => {
      if (engineRef.current === 'native') nativeRef.current?.pause();
      else audioRef.current?.pause();
    });
    set('seekbackward', () => seek(Math.max(0, playbackRef.current.positionMs - 10_000)));
    set('seekforward', () => seek(playbackRef.current.positionMs + 10_000));
    set('seekto', (details) => {
      if (typeof details.seekTime === 'number') seek(details.seekTime * 1_000);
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
  }, [track, play, seek]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    try {
      session.playbackState = !track
        ? 'none'
        : playback.status === 'playing'
          ? 'playing'
          : playback.status === 'paused'
            ? 'paused'
            : 'none';
    } catch {
      // Playback state is advisory.
    }
    if (track && playback.durationMs > 0 && typeof session.setPositionState === 'function') {
      try {
        session.setPositionState({
          duration: playback.durationMs / 1_000,
          position: Math.min(playback.positionMs, playback.durationMs) / 1_000,
          playbackRate: playback.speed || 1,
        });
      } catch {
        // Browsers can reject a position before metadata is ready.
      }
    }
  }, [track, playback.status, playback.positionMs, playback.durationMs, playback.speed]);

  // Persist the live position when the provider itself goes away.
  useEffect(
    () => () => {
      const active = trackRef.current;
      const state = playbackRef.current;
      if (
        active &&
        state.durationMs > 0 &&
        state.positionMs > 0 &&
        state.status !== 'error' &&
        state.status !== 'loading'
      ) {
        saveMediaPosition(active.attachment.id, state.positionMs, state.durationMs);
      }
    },
    []
  );

  const value = useMemo<ChatAudioPlayback>(
    () => ({
      track,
      status: playback.status,
      positionMs: playback.positionMs,
      durationMs: playback.durationMs,
      speed: playback.speed,
      peaks: playback.peaks,
      sleepTimerMinutes,
      bubbleVisible,
      play,
      toggle,
      seek,
      setSpeed,
      setSleepTimer,
      stop,
      registerBubble,
    }),
    [
      track,
      playback,
      sleepTimerMinutes,
      bubbleVisible,
      play,
      toggle,
      seek,
      setSpeed,
      setSleepTimer,
      stop,
      registerBubble,
    ]
  );

  return <ChatAudioContext.Provider value={value}>{children}</ChatAudioContext.Provider>;
}

/** What survives a reload: who the clip belongs to, never where it had got to. */
type StoredTrack = Omit<ChatAudioTrack, 'resolveUrl'>;

function writeMeta(track: ChatAudioTrack): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const stored: StoredTrack = {
      attachment: track.attachment,
      conversationId: track.conversationId,
      messageId: track.messageId,
      threadTitle: track.threadTitle,
      kind: track.kind,
      mine: track.mine,
    };
    sessionStorage.setItem(META_KEY, JSON.stringify(stored));
  } catch {
    // A private window may refuse the store; the clip still plays.
  }
}

function readMeta(): ChatAudioTrack | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTrack>;
    const attachment = parsed.attachment;
    if (
      !attachment ||
      typeof attachment.id !== 'string' ||
      typeof attachment.fileName !== 'string' ||
      typeof attachment.mimeType !== 'string' ||
      typeof attachment.byteSize !== 'number'
    ) {
      return null;
    }
    return {
      attachment,
      conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : '',
      messageId: typeof parsed.messageId === 'string' ? parsed.messageId : '',
      threadTitle: typeof parsed.threadTitle === 'string' ? parsed.threadTitle : '',
      kind: parsed.kind === 'voice' ? 'voice' : 'audio',
      mine: parsed.mine === true,
    };
  } catch {
    return null;
  }
}

/**
 * The signed URL a stored clip plays from. The chat API chunk is fetched on the
 * press, not imported by the shell: the provider lives on every route, and the
 * chats surface already has this module when a bubble is what started the clip.
 */
async function attachmentUrlFor(
  conversationId: string,
  attachmentId: string
): Promise<{ url: string } | null> {
  try {
    const { getChatAttachmentUrl } = await import('@/frontend/api/chats');
    return await getChatAttachmentUrl(conversationId, attachmentId);
  } catch {
    return null;
  }
}

/**
 * Whether the page is inside the Android shell. Checked before the native
 * module is imported so a browser never downloads a media3 controller it cannot
 * use; the module also checks, but that is a network read by then.
 */
function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const bridge = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return bridge?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}
