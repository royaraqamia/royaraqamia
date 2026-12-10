import { CHAT_VOICE_NOTE_MAX_MS } from '@/shared/contracts/chat';

/**
 * The shell's background microphone.
 *
 * A WebView that is backgrounded stops delivering `MediaRecorder` events, so
 * the page cannot keep a voice note alive with the screen off. The shell owns a
 * foreground service and an `AudioRecord` thread instead, writes the same 16 kHz
 * mono WAV the page's encoder writes, and hands the bytes back on `stop()`.
 *
 * The notification's words are passed from the page, never typed into Java, so
 * the site and the shell word the control the same way (ADR-0098). Nothing here
 * runs in a browser: `nativeChatRecorder()` answers `undefined` unless Capacitor
 * says this is the shell.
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

export function nativeChatRecorder(): NativeChatRecorderPlugin | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!bridge?.isNativePlatform?.()) return undefined;
  const plugin = bridge.Plugins?.ChatRecorder;
  return typeof plugin === 'object' && plugin !== null
    ? (plugin as NativeChatRecorderPlugin)
    : undefined;
}

export function recorderLabels(labels: NativeChatRecorderLabels): NativeChatRecorderLabels & {
  maxDurationMs: number;
} {
  return { ...labels, maxDurationMs: labels.maxDurationMs ?? CHAT_VOICE_NOTE_MAX_MS };
}
