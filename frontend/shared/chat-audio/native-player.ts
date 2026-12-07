import {
  CHAT_AUDIO_INITIAL_STATE,
  type ChatAudioPlayer,
  type ChatAudioState,
  type ChatAudioStatus,
  type ChatAudioTrack,
  type RefreshChatAudioUrl,
} from './player';

/**
 * The shell's chat audio engine (issue #2231).
 *
 * It mirrors `frontend/shared/recitation/native-player.ts`: the media service
 * owns the queue, the notification and the clock; this class sends commands,
 * receives `state`, and resyncs a WebView that missed events while it was
 * frozen. It never holds a clip's bytes and never passes an object URL to the
 * service — only the HTTPS signed URL the page asked the server for.
 */

export interface NativeChatAudioStatePayload {
  readonly status: string;
  readonly id: string | null;
  readonly title: string | null;
  readonly position: number;
  readonly duration: number;
  readonly speed: number;
  readonly loaded: boolean;
}

interface ListenerHandle {
  remove?: () => unknown;
}

export interface NativeChatAudioPlugin {
  load(options: {
    tracks: readonly ChatAudioTrack[];
    index?: number;
    positionMs?: number;
  }): Promise<void>;
  refresh(options: { id: string; url: string }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(options: { seconds: number }): Promise<void>;
  setSpeed(options: { speed: number }): Promise<void>;
  stop(): Promise<void>;
  state(): Promise<NativeChatAudioStatePayload>;
  addListener(
    event: 'state',
    listener: (payload: NativeChatAudioStatePayload) => void
  ): ListenerHandle | Promise<ListenerHandle>;
}

const STATUSES: ReadonlySet<string> = new Set<ChatAudioStatus>([
  'idle',
  'loading',
  'playing',
  'paused',
  'error',
]);

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export class NativeChatAudioPlayer implements ChatAudioPlayer {
  private state: ChatAudioState = CHAT_AUDIO_INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private handle: ListenerHandle | null = null;
  private refreshUrl: RefreshChatAudioUrl | null = null;
  private refreshing = false;
  private disposed = false;

  constructor(private readonly plugin: NativeChatAudioPlugin) {
    const handle = plugin.addListener('state', (payload) => this.apply(payload));
    void Promise.resolve(handle)
      .then((value) => {
        this.handle = value;
      })
      .catch(() => {
        // Even without events, `state()` is the resync when the page wakes.
      });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') window.addEventListener('pageshow', this.onPageShow);
    void this.sync();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getState = (): ChatAudioState => this.state;

  async load(
    tracks: readonly ChatAudioTrack[],
    refreshUrl?: RefreshChatAudioUrl
  ): Promise<boolean> {
    if (tracks.length === 0) return false;
    this.refreshUrl = refreshUrl ?? null;
    this.set({ ...this.state, status: 'loading' });
    try {
      await this.plugin.load({ tracks });
      return true;
    } catch {
      this.set({ ...this.state, status: 'error' });
      return false;
    }
  }

  async play(): Promise<void> {
    await this.plugin.play();
  }

  pause(): void {
    void this.plugin.pause().catch(() => {});
  }

  seek(seconds: number): void {
    void this.plugin.seekTo({ seconds: Math.max(seconds, 0) }).catch(() => {});
  }

  setSpeed(speed: number): void {
    this.set({ ...this.state, speed });
    void this.plugin.setSpeed({ speed }).catch(() => {});
  }

  stop(): void {
    this.refreshUrl = null;
    this.set(CHAT_AUDIO_INITIAL_STATE);
    void this.plugin.stop().catch(() => {});
  }

  sync(): void {
    void this.plugin
      .state()
      .then((payload) => this.apply(payload))
      .catch(() => {
        // A service that is not running keeps the last state; the next play
        // loads a fresh queue.
      });
  }

  dispose(): void {
    this.disposed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') window.removeEventListener('pageshow', this.onPageShow);
    void Promise.resolve(this.handle)
      .then((handle) => handle?.remove?.())
      .catch(() => {});
    this.handle = null;
    this.listeners.clear();
  }

  private apply(payload: NativeChatAudioStatePayload): void {
    const status: ChatAudioStatus = STATUSES.has(payload.status)
      ? (payload.status as ChatAudioStatus)
      : 'idle';
    this.set({
      status,
      id: typeof payload.id === 'string' && payload.id.length > 0 ? payload.id : null,
      title: typeof payload.title === 'string' && payload.title.length > 0 ? payload.title : null,
      position: Math.max(number(payload.position, 0), 0),
      duration: Math.max(number(payload.duration, 0), 0),
      speed: number(payload.speed, 1) > 0 ? number(payload.speed, 1) : 1,
      loaded: payload.loaded === true,
    });
  }

  private set(next: ChatAudioState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** Mint a new signed URL after the WebView resumes from a pause. */
  private async mintAndRefresh(): Promise<void> {
    if (this.disposed || this.refreshing || !this.state.loaded || !this.state.id) return;
    if (!this.refreshUrl) return;
    this.refreshing = true;
    try {
      const url = await this.refreshUrl();
      if (url) await this.plugin.refresh({ id: this.state.id, url });
    } catch {
      // A URL that cannot be minted is a later seek's problem, not a stop.
    } finally {
      this.refreshing = false;
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    void this.mintAndRefresh();
    this.sync();
  };

  private readonly onPageShow = (): void => {
    void this.mintAndRefresh();
    this.sync();
  };
}
