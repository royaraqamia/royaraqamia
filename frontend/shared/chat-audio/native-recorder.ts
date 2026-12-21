import { CHAT_VOICE_NOTE_MAX_MS } from '@/shared/contracts/chat-constants';
import { isGenericVoiceNoteName, voiceNoteFileName } from './voice-file-name';

/**
 * The shell's background microphone.
 *
 * A WebView that is backgrounded stops delivering `MediaRecorder` events, so
 * the page cannot keep a voice note alive with the screen off. The shell owns a
 * foreground service and an `AudioRecord` thread instead, writes the same 16 kHz
 * mono WAV the page's encoder writes, and hands the bytes back on `stop()`.
 *
 * Everything here is loaded only inside the shell, with a dynamic import, so a
 * browser never pays for the controller on a route that draws the assistant
 * panel. The notification's words are passed from the page, never typed into
 * Java, so the site and the shell word the control the same way (ADR-0098).
 */

export interface NativeChatRecorderLabels {
  title: string;
  stop: string;
  cancel: string;
  /** The allowance the service stops at; the page's cap can be lower than the contract's. */
  maxDurationMs?: number;
}

export interface NativeChatRecorderState {
  status: 'idle' | 'recording' | 'paused' | 'ready';
  elapsedMs: number;
  level: number;
}

export interface NativeChatRecorderPayload {
  base64: string;
  durationMs: number;
  mimeType: string;
  fileName: string;
}

export interface NativeChatRecorderPlugin {
  start(options: NativeChatRecorderLabels & { maxDurationMs?: number }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<NativeChatRecorderPayload | null>;
  cancel(): Promise<void>;
  state(): Promise<NativeChatRecorderState>;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
}

export interface NativeRecorderCallbacks {
  onTick(elapsedMs: number, level: number | null): void;
  /** The service stopped itself at the cap or from its notification. */
  onReady(): void;
  /** The service is gone without a clip (a cancel, or a capture that failed). */
  onIdle(): void;
}

export interface NativeRecorderController {
  pause(): void;
  resume(): void;
  stop(): Promise<{ file: File; durationMs: number } | null>;
  cancel(): void;
}

/** The plugin, or `undefined` where Capacitor is not the shell. */
function nativeChatRecorder(): NativeChatRecorderPlugin | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!bridge?.isNativePlatform?.()) return undefined;
  const plugin = bridge.Plugins?.ChatRecorder;
  return typeof plugin === 'object' && plugin !== null
    ? (plugin as NativeChatRecorderPlugin)
    : undefined;
}

/**
 * Opens the shell's recorder and returns the page's handle on it. The interval
 * is the page's own clock; while the WebView is frozen the service keeps
 * counting and `state()` is the resync when the page wakes.
 */
export async function startNativeRecording(
  labels: NativeChatRecorderLabels,
  callbacks: NativeRecorderCallbacks
): Promise<NativeRecorderController | null> {
  const plugin = nativeChatRecorder();
  if (!plugin) return null;

  await plugin.start({
    ...labels,
    maxDurationMs: labels.maxDurationMs ?? CHAT_VOICE_NOTE_MAX_MS,
  });

  let active = true;
  let timer: ReturnType<typeof setInterval> | null = null;

  const clear = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const poll = async (): Promise<void> => {
    if (!active) return;
    try {
      const state = await plugin.state();
      if (!active) return;
      if (state.status === 'ready') {
        clear();
        callbacks.onReady();
        return;
      }
      if (state.status === 'idle') {
        clear();
        active = false;
        callbacks.onIdle();
        return;
      }
      callbacks.onTick(
        Math.max(0, Number(state.elapsedMs) || 0),
        state.status === 'paused' ? null : Number(state.level) || 0
      );
    } catch {
      // A frozen bridge is the next tick's problem; `state()` is the resync.
    }
  };

  timer = setInterval(() => {
    void poll();
  }, 100);

  return {
    pause(): void {
      void plugin.pause().catch(() => undefined);
    },
    resume(): void {
      void plugin.resume().catch(() => undefined);
    },
    async stop(): Promise<{ file: File; durationMs: number } | null> {
      active = false;
      clear();
      const payload = await plugin.stop();
      if (!payload) return null;
      return { file: fileFromBase64(payload), durationMs: payload.durationMs };
    },
    cancel(): void {
      active = false;
      clear();
      void plugin.cancel().catch(() => undefined);
    },
  };
}

/** The shell hands the finished WAV back as base64; the upload path wants a `File`. */
function fileFromBase64(payload: NativeChatRecorderPayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const name =
    payload.fileName && !isGenericVoiceNoteName(payload.fileName)
      ? payload.fileName
      : voiceNoteFileName();
  return new File([bytes], name, {
    type: payload.mimeType || 'audio/wav',
  });
}
