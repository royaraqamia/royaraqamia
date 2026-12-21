import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NativeChatAudioPlayer,
  type NativeChatAudioPlugin,
  type NativeChatAudioStatePayload,
} from '@/frontend/shared/chat-audio/native-player';
import type { ChatAudioTrack } from '@/frontend/shared/chat-audio/player';

const IDLE: NativeChatAudioStatePayload = {
  status: 'idle',
  id: null,
  title: null,
  position: 0,
  duration: 0,
  speed: 1,
  loaded: false,
};

const PLAYING: NativeChatAudioStatePayload = {
  status: 'playing',
  id: 'note-1',
  title: 'رسالة صوتيَّة',
  position: 12.5,
  duration: 30,
  speed: 1.5,
  loaded: true,
};

const TRACK: ChatAudioTrack = {
  id: 'note-1',
  url: 'https://example.test/signed?token=abc',
  title: 'رسالة صوتيَّة',
};

class FakePlugin implements NativeChatAudioPlugin {
  payload: NativeChatAudioStatePayload = IDLE;
  readonly calls: string[] = [];
  private listener: ((payload: NativeChatAudioStatePayload) => void) | null = null;

  addListener(
    _event: 'state',
    listener: (payload: NativeChatAudioStatePayload) => void
  ): { remove: () => void } {
    this.listener = listener;
    return {
      remove: () => {
        this.listener = null;
      },
    };
  }

  emit(payload: NativeChatAudioStatePayload): void {
    this.payload = payload;
    this.listener?.(payload);
  }

  async load(options: { tracks: readonly ChatAudioTrack[] }): Promise<void> {
    this.calls.push(`load:${options.tracks.map((track) => track.url).join(',')}`);
  }

  async refresh(options: { id: string; url: string }): Promise<void> {
    this.calls.push(`refresh:${options.id}:${options.url}`);
  }

  async play(): Promise<void> {
    this.calls.push('play');
  }

  async pause(): Promise<void> {
    this.calls.push('pause');
  }

  async seekTo(options: { seconds: number }): Promise<void> {
    this.calls.push(`seekTo:${options.seconds}`);
  }

  async setSpeed(options: { speed: number }): Promise<void> {
    this.calls.push(`setSpeed:${options.speed}`);
  }

  async stop(): Promise<void> {
    this.calls.push('stop');
  }

  async state(): Promise<NativeChatAudioStatePayload> {
    return this.payload;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the shell chat audio player', () => {
  it('reports the service state instead of keeping a second clock', async () => {
    const plugin = new FakePlugin();
    const player = new NativeChatAudioPlayer(plugin);

    plugin.emit(PLAYING);

    expect(player.getState()).toMatchObject({
      status: 'playing',
      id: 'note-1',
      position: 12.5,
      duration: 30,
      speed: 1.5,
      loaded: true,
    });
    player.dispose();
  });

  it('streams a signed URL and mints another one after the page wakes', async () => {
    const plugin = new FakePlugin();
    const player = new NativeChatAudioPlayer(plugin);
    const refreshUrl = vi.fn(async () => 'https://example.test/signed?token=fresh');

    expect(await player.load([TRACK], refreshUrl)).toBe(true);
    await player.play();
    plugin.emit(PLAYING);
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() =>
      expect(plugin.calls).toContain('refresh:note-1:https://example.test/signed?token=fresh')
    );
    expect(plugin.calls).toContain(`load:${TRACK.url}`);
    expect(plugin.calls).toContain('play');
    player.dispose();
  });

  it('sends speed and seek to the service and stops it on demand', async () => {
    const plugin = new FakePlugin();
    const player = new NativeChatAudioPlayer(plugin);

    player.setSpeed(2);
    player.seek(7.5);
    player.pause();
    player.stop();

    expect(plugin.calls).toContain('setSpeed:2');
    expect(plugin.calls).toContain('seekTo:7.5');
    expect(plugin.calls).toContain('pause');
    expect(plugin.calls).toContain('stop');
    expect(player.getState()).toMatchObject({ status: 'idle', loaded: false });
    player.dispose();
  });
});
