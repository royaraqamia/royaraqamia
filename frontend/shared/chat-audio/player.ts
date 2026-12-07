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

import type { NativeChatAudioPlugin } from './native-player';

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
let loading: Promise<ChatAudioPlayer | null> | null = null;

/**
 * Returns the shell's player, or `null` where the browser is the player.
 *
 * The bridge is a dynamic import behind the platform check: a browser must not
 * pay for a media3 controller's code on every route that draws a voice note
 * (the runtime script weight budget). Only a real Capacitor plugin loads it.
 */
export function chatAudioPlayer(): Promise<ChatAudioPlayer | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (instance) return Promise.resolve(instance);
  if (loading) return loading;

  loading = (async () => {
    const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
    try {
      if (bridge?.isNativePlatform?.() !== true) return null;
    } catch {
      return null;
    }
    const plugin = nativePlugin<NativeChatAudioPlugin>('ChatAudioPlayer');
    if (!plugin) return null;
    const { NativeChatAudioPlayer } = await import('./native-player');
    instance = new NativeChatAudioPlayer(plugin);
    return instance;
  })();
  return loading;
}

/** The player already loaded by a press; a seek needs no second round trip. */
export function currentChatAudioPlayer(): ChatAudioPlayer | null {
  return instance;
}

/** For tests and hot reload: forget the singleton without stopping a service. */
export function resetChatAudioPlayer(): void {
  instance?.dispose();
  instance = null;
  loading = null;
}
