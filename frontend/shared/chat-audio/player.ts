/**
 * The page's half of chat audio (issue #2231).
 *
 * In the shell, Android owns the player: a media3 service keeps a voice note
 * playing after the WebView is paused, and the notification owns the controls.
 * This module is the narrow seam the two chat players use — the inline voice
 * note and the shared viewer's audio renderer. In a browser the seam is absent
 * and both keep their own `HTMLAudioElement`, so web playback is untouched.
 *
 * A clip is never cached on the device (ADR-0246): the track carries a fresh
 * short-lived signed URL, and `refreshUrl` mints another one when the page
 * wakes so a later seek does not use an expired token.
 */

import { NativeChatAudioPlayer, type NativeChatAudioPlugin } from './native-player';

export interface ChatAudioTrack {
  readonly id: string;
  readonly url: string;
  readonly title: string;
}

export type ChatAudioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface ChatAudioState {
  readonly status: ChatAudioStatus;
  readonly id: string | null;
  readonly title: string | null;
  /** Seconds, like an `<audio>` element's `currentTime`. */
  readonly position: number;
  readonly duration: number;
  readonly speed: number;
  readonly loaded: boolean;
}

export const CHAT_AUDIO_INITIAL_STATE: ChatAudioState = {
  status: 'idle',
  id: null,
  title: null,
  position: 0,
  duration: 0,
  speed: 1,
  loaded: false,
};

export type RefreshChatAudioUrl = () => Promise<string | null>;

export interface ChatAudioPlayer {
  load(tracks: readonly ChatAudioTrack[], refreshUrl?: RefreshChatAudioUrl): Promise<boolean>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setSpeed(speed: number): void;
  stop(): void;
  sync(): void;
  subscribe(listener: () => void): () => void;
  getState(): ChatAudioState;
  dispose(): void;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
}

function nativePlugin<T>(name: string): T | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  const plugin = bridge?.Plugins?.[name];
  return typeof plugin === 'object' && plugin !== null ? (plugin as T) : undefined;
}

let instance: ChatAudioPlayer | null = null;

/** Returns the shell's player, or `null` where the browser is the player. */
export function chatAudioPlayer(): ChatAudioPlayer | null {
  if (typeof window === 'undefined') return null;
  if (instance) return instance;
  const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  try {
    if (bridge?.isNativePlatform?.() !== true) return null;
  } catch {
    return null;
  }
  const plugin = nativePlugin<NativeChatAudioPlugin>('ChatAudioPlayer');
  if (!plugin) return null;
  instance = new NativeChatAudioPlayer(plugin);
  return instance;
}

/** For tests and hot reload: forget the singleton without stopping a service. */
export function resetChatAudioPlayer(): void {
  instance?.dispose();
  instance = null;
}
