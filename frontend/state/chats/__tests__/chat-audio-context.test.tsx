import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/chats/c-1',
  useSearchParams: () => new URLSearchParams(),
}));

import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { VoiceNotePlayer } from '@/frontend/ui/chats/voice-note-player';
import {
  readMediaProgress,
  resetMediaProgress,
  writeMediaProgress,
} from '@/frontend/shared/media-progress';
import { resetAudioFocus } from '@/frontend/shared/audio-focus';
import type { ChatAttachment } from '@/shared/contracts/chat';

type FakeAudio = HTMLAudioElement & { __duration?: number; __time?: number; __paused?: boolean };

const VOICE: ChatAttachment = {
  id: 'ctx-voice-1',
  fileName: 'voice.wav',
  mimeType: 'audio/wav',
  byteSize: 960_000,
};

let currentAudio: FakeAudio | null = null;

beforeEach(() => {
  resetAudioFocus();
  resetMediaProgress();
  currentAudio = null;
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    configurable: true,
    get(this: FakeAudio) {
      return this.__duration ?? 30;
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get(this: FakeAudio) {
      return this.__time ?? 0;
    },
    set(this: FakeAudio, value: number) {
      this.__time = Number(value);
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
    configurable: true,
    get(this: FakeAudio) {
      return this.__paused ?? true;
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: FakeAudio) {
    currentAudio = this;
    this.__paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: FakeAudio) {
    this.__paused = true;
    this.dispatchEvent(new Event('pause'));
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetMediaProgress();
  resetAudioFocus();
  delete (navigator as { mediaSession?: unknown }).mediaSession;
  delete (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
});

function surface() {
  render(
    <ChatAudioProvider>
      <VoiceNotePlayer
        conversationId="c-1"
        attachment={VOICE}
        messageId="m-1"
        threadTitle="نور"
        mine
        resolveUrl={async () => 'blob:voice'}
      />
    </ChatAudioProvider>
  );
}

describe('ChatAudioContext playback details', () => {
  it('registers Media Session handlers and resumes a saved clip position', async () => {
    const handlers = new Map<string, ((details?: unknown) => void) | null>();
    const session = {
      metadata: null as MediaMetadata | null,
      playbackState: 'none',
      setActionHandler: vi.fn((action: string, handler: ((details?: unknown) => void) | null) => {
        handlers.set(action, handler);
      }),
      setPositionState: vi.fn(),
    };
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session });
    vi.stubGlobal(
      'MediaMetadata',
      class {
        title?: string;
        constructor(init: { title?: string }) {
          this.title = init.title;
        }
      }
    );
    writeMediaProgress('ctx-voice-1', {
      positionMs: 12_000,
      durationMs: 30_000,
      completed: false,
      updatedAt: 1,
    });

    surface();
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));
    await waitFor(() => expect(currentAudio).not.toBeNull());
    const audio = currentAudio!;
    audio.__duration = 30;
    act(() => {
      fireEvent.loadedMetadata(audio);
    });
    expect(audio.__time).toBe(12);
    expect(handlers.get('play')).toBeTypeOf('function');
    expect(handlers.get('pause')).toBeTypeOf('function');
    expect(handlers.get('seekbackward')).toBeTypeOf('function');
    expect(handlers.get('seekforward')).toBeTypeOf('function');
    expect(handlers.get('seekto')).toBeTypeOf('function');

    handlers.get('seekforward')?.({ seekOffset: 10 });
    expect(audio.__time).toBe(22);
    handlers.get('seekto')?.({ seekTime: 30 });
    expect(audio.__time).toBe(30);
    expect(readMediaProgress('ctx-voice-1')?.completed).toBe(true);
  });

  it('saves the clip position across stop and the ended event records completion', async () => {
    surface();
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));
    await waitFor(() => expect(currentAudio).not.toBeNull());
    const audio = currentAudio!;
    audio.__duration = 30;
    act(() => {
      fireEvent.loadedMetadata(audio);
    });
    audio.__time = 14;
    act(() => {
      fireEvent.timeUpdate(audio);
    });
    act(() => {
      fireEvent.ended(audio);
    });
    expect(readMediaProgress('ctx-voice-1')?.completed).toBe(true);
  });
});
