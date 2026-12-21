'use client';

import {
  CHAT_VOICE_NOTE_MIN_MS,
  CHAT_VOICE_NOTE_SAMPLE_RATE,
  CHAT_VOICE_NOTE_MAX_MS,
} from '@/shared/contracts/chat-constants';
import { useCallback, useEffect, useReducer, useRef } from 'react';

import { claimAudioFocus, releaseAudioFocus } from '@/frontend/shared/audio-focus';
import { voiceNoteFileName } from '@/frontend/shared/chat-audio/voice-file-name';
import type {
  NativeChatRecorderLabels,
  NativeRecorderController,
} from '@/frontend/shared/chat-audio/native-recorder';
import {
  VOICE_LEVEL_BARS,
  voiceRecorderInitialState,
  voiceRecorderReducer,
} from './use-voice-recorder.reducer';

/**
 * A voice note, recorded in the browser and handed over as a WAV file
 * (ADR-0126, ADR-0127).
 *
 * The gateway transcribes WAV natively, the bridge learned that OGG is the only
 * fallback worth carrying, and the browser records WebM/Opus or MP4/AAC — so the
 * clip is decoded and re-rendered at 16 kHz mono in the page: one file every
 * audio path accepts, small enough to send, good enough to play. `MediaRecorder`'s
 * own container is never uploaded.
 *
 * The capture is a small state machine, not a boolean: open, paused, stopping.
 * Pause is what WhatsApp and Telegram added to a locked recording, and the
 * elapsed clock is kept in wall time so a pause neither counts nor rewinds. A
 * capture claims audio focus while it runs, so a recitation or a note cannot
 * play into the microphone; the previous sound stays paused, as it does when
 * two players trade focus.
 *
 * Browser-only by construction (`MediaRecorder`, `OfflineAudioContext`), so the
 * recording itself is not unit-tested; the encoder and the peaks are, and the
 * turn's transcription path is.
 */
export interface VoiceRecorderState {
  /** Microphone is capturing, paused or not. */
  isRecording: boolean;
  /** The capture is open and no audio is being written. */
  isPaused: boolean;
  /** The clip is being decoded and re-rendered. */
  isPreparing: boolean;
  /** How long the current capture has run, for the timer the bar draws. */
  elapsedMs: number;
  /** The last few loudness readings, 0–1, for the bar's live waveform. */
  levels: number[];
  /** A sentence for the composer, or null. */
  error: string | null;
  /** Opens the microphone. False when the device or the permission refused. */
  start(labels?: NativeChatRecorderLabels): Promise<boolean>;
  /**
   * Stops and answers the WAV, or `null` when nothing usable was captured — a
   * hold shorter than the minimum, or a stream that died. The sentence explaining
   * it is already in `error`.
   */
  stop(): Promise<File | null>;
  /** Stops and throws the capture away. */
  cancel(): void;
  /** Stops writing but keeps the microphone open. */
  pause(): void;
  /** Continues a paused capture. */
  resume(): void;
  /** Drops the last error sentence, before the next attempt. */
  reset(): void;
}

/** The sentence a refused microphone shows — the same on both composers. */
export const VOICE_PERMISSION_ERROR = 'تعذّر التسجيل. تحقّق من إذن الميكروفون.';
/** A tap, not a note: nothing is sent, and the bar says why. */
export const VOICE_TOO_SHORT_ERROR = 'اضغط مطوّلاً للتسجيل، ثم اترك الزر للإرسال.';

/**
 * Why a capture ended without the composer's own stop press. `ready` is the
 * shell's service finishing from the notification or at the cap: the member
 * asked for it to send. `interrupted` is the microphone disappearing: the bytes
 * are kept, but nobody asked to send them yet.
 */
export type VoiceCaptureEnd = 'ready' | 'interrupted';

export interface VoiceRecorderOptions {
  /**
   * A clip the recorder finished by itself. The composer owns what to do with
   * it — send a `ready` clip, stage an `interrupted` one — because only the
   * surface knows whether it is a thread or a question.
   */
  onFinished?: (file: File, reason: VoiceCaptureEnd) => void;
}

/** How often the timer and the level meter read the capture. */
const TICK_MS = 100;

export function useVoiceRecorder(options: VoiceRecorderOptions = {}): VoiceRecorderState {
  const [state, dispatch] = useReducer(voiceRecorderReducer, undefined, voiceRecorderInitialState);
  const { isRecording, isPaused, isPreparing, elapsedMs, levels, error } = state;
  const onFinished = useRef(options.onFinished);
  onFinished.current = options.onFinished;

  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const context = useRef<AudioContext | null>(null);
  const chunks = useRef<Blob[]>([]);
  /** The wall clock of the current unpaused segment. */
  const startedAt = useRef(0);
  /** Everything captured before the current segment, pauses excluded. */
  const accumulated = useRef(0);
  const pausedAt = useRef<number | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const starting = useRef(false);
  const finishing = useRef(false);
  const mounted = useRef(true);
  /** The shell's recorder, when the page is running inside the app. */
  const native = useRef<NativeRecorderController | null>(null);
  /** The poller can find a finished capture before the member presses stop. */
  const finishRef = useRef<(keep: boolean) => Promise<File | null>>(async () => null);

  const reset = useCallback(() => dispatch({ type: 'attempted' }), []);

  const elapsedNow = useCallback((): number => {
    const paused = pausedAt.current;
    if (paused !== null) return accumulated.current;
    return accumulated.current + (Date.now() - startedAt.current);
  }, []);

  /** Everything a capture opened, closed exactly once. */
  const release = useCallback(() => {
    if (ticker.current !== null) {
      clearInterval(ticker.current);
      ticker.current = null;
    }
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
    analyser.current = null;
    void context.current?.close().catch(() => undefined);
    context.current = null;
  }, []);

  /** Reads one loudness value for the bar, or null on a device without an analyser. */
  const readLevel = useCallback((): number | null => {
    const node = analyser.current;
    if (!node) return null;
    const bins = new Uint8Array(node.frequencyBinCount);
    node.getByteFrequencyData(bins);
    return bins.reduce((sum, value) => sum + value, 0) / bins.length / 255;
  }, []);

  const tick = useCallback(() => {
    const paused = pausedAt.current !== null;
    dispatch({
      type: 'ticked',
      elapsedMs: elapsedNow(),
      level: paused ? null : readLevel(),
    });
  }, [elapsedNow, readLevel]);

  /**
   * A stream that dies (the device is unplugged, another app takes the mic, the
   * recorder errors) ends the capture instead of leaving a bar nothing can stop.
   *
   * The bytes already captured are not thrown away: the capture is finalized
   * through the ordinary stop path, so the composer gets a WAV it can stage
   * unsent. The member did not ask to send, so nothing is sent blind.
   */
  const interrupted = useCallback(() => {
    if (!recorder.current) return;
    void finishRef.current(true).then((file) => {
      if (!file || !mounted.current) return;
      onFinished.current?.(file, 'interrupted');
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = recorder.current;
      recorder.current = null;
      finishing.current = false;
      if (active && active.state !== 'inactive') {
        try {
          active.stop();
        } catch {
          // Nothing to stop.
        }
      }
      const controller = native.current;
      native.current = null;
      if (controller) controller.cancel();
      release();
      releaseAudioFocus('recording');
    };
  }, [release]);

  /**
   * The shell's recorder lives behind a dynamic import: only an installed app
   * loads the controller, so a browser route never pays for it.
   *
   * `missing` is not a refusal: it is a shell older than the recorder bridge,
   * whose WebView can still open the microphone itself. The caller falls back
   * to that rather than telling a member their permission is wrong (#2388).
   */
  const startShell = useCallback(
    async (labels?: NativeChatRecorderLabels): Promise<'started' | 'missing' | 'failed'> => {
      starting.current = true;
      try {
        const { startNativeRecording } =
          await import('@/frontend/shared/chat-audio/native-recorder');
        const controller = await startNativeRecording(
          labels ?? { title: '', stop: '', cancel: '' },
          {
            onTick: (elapsed, level) => dispatch({ type: 'ticked', elapsedMs: elapsed, level }),
            onReady: () => {
              // The service stopped itself — the notification's stop-and-send or
              // the cap. The WAV must reach the composer, not die in this hook:
              // the notification promised to send it.
              void finishRef.current(true).then((file) => {
                if (!file || !mounted.current) return;
                onFinished.current?.(file, 'ready');
              });
            },
            onIdle: () => {
              native.current = null;
              release();
              releaseAudioFocus('recording');
              dispatch({ type: 'captureStopped' });
            },
          }
        );
        if (!controller) return 'missing';
        if (!mounted.current) {
          controller.cancel();
          return 'failed';
        }
        native.current = controller;
        dispatch({ type: 'captureStarted' });
        claimAudioFocus('recording');
        return 'started';
      } catch {
        dispatch({ type: 'failed', message: VOICE_PERMISSION_ERROR });
        return 'failed';
      } finally {
        starting.current = false;
      }
    },
    [release]
  );

  const start = useCallback(
    async (labels?: NativeChatRecorderLabels) => {
      dispatch({ type: 'attempted' });
      if (recorder.current || native.current || starting.current || finishing.current) return false;

      if (isNativeShell()) {
        const shell = await startShell(labels);
        if (shell !== 'missing') return shell === 'started';
        // A shell older than the recorder bridge — the released 1.8.0 — has no
        // `ChatRecorder` plugin, but its WebView still opens the microphone:
        // `getUserMedia` asks Android for the same RECORD_AUDIO permission, and
        // Capacitor's chrome client grants it. The page must not be newer than
        // the app in a way that breaks recording, so fall through to it.
      }

      starting.current = true;
      try {
        const captured = await openMicrophone();
        // The permission prompt can outlive the composer: a stream opened after
        // unmount would keep the microphone indicator on forever.
        if (!mounted.current) {
          for (const track of captured.getTracks()) track.stop();
          return false;
        }

        const mime = preferredMimeType();
        const next = mime
          ? new MediaRecorder(captured, { mimeType: mime })
          : new MediaRecorder(captured);

        // The meter is what makes the bar move while the member speaks. A device
        // without an analyser still records: the bars simply stay flat.
        try {
          const audio = new AudioContext();
          if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
          const node = audio.createAnalyser();
          node.fftSize = VOICE_LEVEL_BARS * 2;
          audio.createMediaStreamSource(captured).connect(node);
          context.current = audio;
          analyser.current = node;
        } catch {
          analyser.current = null;
        }

        chunks.current = [];
        accumulated.current = 0;
        pausedAt.current = null;
        startedAt.current = Date.now();

        for (const track of captured.getAudioTracks()) {
          track.addEventListener('ended', interrupted);
        }
        next.addEventListener('error', interrupted);
        next.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) chunks.current.push(event.data);
        });

        next.start(TICK_MS);
        recorder.current = next;
        stream.current = captured;
        dispatch({ type: 'captureStarted' });
        claimAudioFocus('recording');
        ticker.current = setInterval(tick, TICK_MS);

        return true;
      } catch {
        release();
        dispatch({ type: 'failed', message: VOICE_PERMISSION_ERROR });
        return false;
      } finally {
        starting.current = false;
      }
    },
    [interrupted, release, startShell, tick]
  );

  const pause = useCallback(() => {
    const controller = native.current;
    if (controller) {
      controller.pause();
      dispatch({ type: 'paused' });
      return;
    }

    const active = recorder.current;
    if (!active || active.state !== 'recording') return;
    try {
      active.pause();
    } catch {
      return;
    }
    accumulated.current += Date.now() - startedAt.current;
    pausedAt.current = Date.now();
    dispatch({ type: 'paused' });
  }, []);

  const resume = useCallback(() => {
    const controller = native.current;
    if (controller) {
      controller.resume();
      dispatch({ type: 'resumed' });
      return;
    }

    const active = recorder.current;
    if (!active || active.state !== 'paused') return;
    try {
      active.resume();
    } catch {
      return;
    }
    startedAt.current = Date.now();
    pausedAt.current = null;
    dispatch({ type: 'resumed' });
  }, []);

  const finish = useCallback(
    async (keep: boolean): Promise<File | null> => {
      const controller = native.current;
      if (controller) {
        if (finishing.current) return null;
        finishing.current = true;
        dispatch({ type: 'prepareStarted' });

        try {
          const result = await controller.stop();
          native.current = null;
          release();
          releaseAudioFocus('recording');
          dispatch({ type: 'captureStopped' });

          if (!result) return null;
          if (!keep || result.durationMs < CHAT_VOICE_NOTE_MIN_MS) {
            if (keep) dispatch({ type: 'failed', message: VOICE_TOO_SHORT_ERROR });
            return null;
          }
          return result.file;
        } catch {
          native.current = null;
          release();
          releaseAudioFocus('recording');
          dispatch({ type: 'failed', message: VOICE_PERMISSION_ERROR });
          return null;
        } finally {
          finishing.current = false;
          dispatch({ type: 'prepareFinished' });
        }
      }

      const active = recorder.current;
      // The cap effect and the release can both ask to finish in the same tick;
      // only the first owns the stop. A second stop on an inactive recorder is
      // what used to leave the mic dead until a reload.
      if (!active || finishing.current) return null;

      finishing.current = true;
      const held = elapsedNow();
      dispatch({ type: 'prepareStarted' });

      try {
        const recorded = await stopRecorder(active, chunks.current);
        recorder.current = null;
        release();
        releaseAudioFocus('recording');
        dispatch({ type: 'captureStopped' });

        if (!keep || held < CHAT_VOICE_NOTE_MIN_MS) {
          if (keep) dispatch({ type: 'failed', message: VOICE_TOO_SHORT_ERROR });
          return null;
        }

        return await toWav(recorded);
      } catch {
        // The capture is over even when the stop failed; clear it so the next
        // press opens a fresh recorder instead of returning the dead one.
        recorder.current = null;
        release();
        releaseAudioFocus('recording');
        dispatch({ type: 'failed', message: VOICE_PERMISSION_ERROR });
        return null;
      } finally {
        finishing.current = false;
        dispatch({ type: 'prepareFinished' });
      }
    },
    [elapsedNow, release]
  );

  const stop = useCallback(() => finish(true), [finish]);
  const cancel = useCallback(() => {
    const controller = native.current;
    if (controller) {
      native.current = null;
      controller.cancel();
      release();
      releaseAudioFocus('recording');
      dispatch({ type: 'captureStopped' });
      return;
    }
    void finish(false);
  }, [finish, release]);

  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  return {
    isRecording,
    isPaused,
    isPreparing,
    elapsedMs,
    levels,
    error,
    start,
    stop,
    cancel,
    pause,
    resume,
    reset,
  };
}

/**
 * The shell's bridge, checked without importing the controller. A browser and
 * the static export both answer false.
 */
function isNativeShell(): boolean {
  if (typeof globalThis === 'undefined') return false;
  const bridge = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return bridge?.isNativePlatform?.() === true;
}

/**
 * The microphone with the three filters a voice note wants. A browser that
 * refuses a constraint still records with the device defaults; a refused
 * permission is the caller's error, not something to retry blind.
 */
async function openMicrophone(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (error) {
    if (!isConstraintRefusal(error)) throw error;
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

function isConstraintRefusal(error: unknown): boolean {
  if (typeof DOMException === 'undefined' || !(error instanceof DOMException)) return false;
  return (
    error.name === 'OverconstrainedError' ||
    error.name === 'NotSupportedError' ||
    error.name === 'TypeError'
  );
}

/** Stops without rejecting: a recorder already inactive still yields its bytes. */
function stopRecorder(active: MediaRecorder, chunks: Blob[]): Promise<Blob> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve(new Blob(chunks, { type: active.mimeType }));
    };

    if (active.state === 'inactive') {
      done();
      return;
    }
    active.addEventListener('stop', done, { once: true });
    try {
      active.stop();
    } catch {
      done();
    }
  });
}

/** The first container this browser will actually record. */
export function preferredMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const candidate of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return '';
}

/** Decode whatever the browser recorded, re-render it at 16 kHz mono, wrap in WAV. */
export async function toWav(recorded: Blob): Promise<File> {
  const decoded = await decode(recorded);
  const rate = CHAT_VOICE_NOTE_SAMPLE_RATE;
  const frames = Math.max(1, Math.ceil(decoded.duration * rate));
  const offline = new OfflineAudioContext(1, frames, rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();

  const rendered = await offline.startRendering();
  const bytes = encodeWav(rendered.getChannelData(0), rate);
  return new File([bytes], voiceNoteFileName(), { type: 'audio/wav' });
}

async function decode(recorded: Blob): Promise<AudioBuffer> {
  const context = new AudioContext();
  try {
    return await context.decodeAudioData(await recorded.arrayBuffer());
  } finally {
    await context.close();
  }
}

/**
 * The shape helper moved next to the player's cache so the bubble and the float
 * share one decode. Re-exported here because the recorder's tests and the
 * composer's staged preview have always imported it from this module.
 */
export { peaksOf } from '@/frontend/shared/chat-audio/peaks';

/** A mono 16-bit PCM WAV: 44-byte header, then the samples little-endian. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

/** The ceiling the bar counts towards, exported so the UI never re-states it. */
export const VOICE_NOTE_MAX_MS = CHAT_VOICE_NOTE_MAX_MS;
