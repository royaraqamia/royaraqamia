import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { ChatAudioState } from '@/frontend/shared/chat-audio/player';
import type { ChatAttachment } from '@/shared/contracts/chat';

const native = vi.hoisted(() => {
  let state: ChatAudioState = {
    status: 'idle',
    id: null,
    title: null,
    position: 0,
    duration: 0,
    speed: 1,
    loaded: false,
  };
  const listeners = new Set<() => void>();
  const controller = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: vi.fn(async (tracks: readonly { id: string }[]) => {
      state = {
        ...state,
        status: 'loading',
        id: tracks[0]?.id ?? null,
        loaded: true,
        duration: 18,
      };
      for (const listener of listeners) listener();
      return true;
    }),
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    seek: vi.fn(),
    setSpeed: vi.fn(),
    stop: vi.fn(() => {
      state = {
        status: 'idle',
        id: null,
        title: null,
        position: 0,
        duration: 0,
        speed: 1,
        loaded: false,
      };
      for (const listener of listeners) listener();
    }),
    sync: vi.fn(),
    dispose: vi.fn(),
  };
  return {
    controller,
    set(next: Partial<ChatAudioState>) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
    reset() {
      state = {
        status: 'idle',
        id: null,
        title: null,
        position: 0,
        duration: 0,
        speed: 1,
        loaded: false,
      };
      listeners.clear();
      controller.load.mockClear();
      controller.play.mockClear();
      controller.pause.mockClear();
      controller.seek.mockClear();
      controller.setSpeed.mockClear();
      controller.stop.mockClear();
    },
  };
});

vi.mock('@/frontend/shared/chat-audio/player', () => ({
  chatAudioPlayer: async () => native.controller,
}));

vi.mock('@/frontend/api/chats', () => ({
  getChatAttachmentUrl: async () => ({
    url: 'https://example.test/signed?token=abc',
    fileName: 'voice-note.wav',
    inline: false,
  }),
}));

import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { VoiceNotePlayer } from '@/frontend/ui/chats/voice-note-player';

const VOICE: ChatAttachment = {
  id: 'voice-fallback-1',
  fileName: 'voice-note.wav',
  mimeType: 'audio/wav',
  byteSize: 960_000,
};

let currentAudio: HTMLAudioElement | null = null;

beforeEach(() => {
  native.reset();
  currentAudio = null;
  (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor = {
    isNativePlatform: () => true,
  };
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLAudioElement
  ) {
    currentAudio = this;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

function surface() {
  render(
    <ChatAudioProvider>
      <VoiceNotePlayer
        conversationId="c-1"
        attachment={VOICE}
        messageId="m-1"
        threadTitle="نور"
        mine={false}
        resolveUrl={async () => 'blob:voice-cached'}
      />
    </ChatAudioProvider>
  );
}

describe('chat voice note native fallback', () => {
  it('plays the cached blob when the native stream errors', async () => {
    surface();
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));

    await waitFor(() => expect(native.controller.play).toHaveBeenCalled());
    await act(async () => {
      native.set({ status: 'error' });
    });

    await waitFor(() => expect(currentAudio).not.toBeNull());
    expect(native.controller.stop).toHaveBeenCalled();
  });

  it('plays the cached blob when the native start stays silent', async () => {
    vi.useFakeTimers();
    surface();
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(native.controller.play).toHaveBeenCalled();
    expect(currentAudio).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    expect(currentAudio).not.toBeNull();
    expect(native.controller.stop).toHaveBeenCalled();
  });
});
