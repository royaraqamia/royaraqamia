import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/community',
  useSearchParams: () => new URLSearchParams(),
}));

import type { ChatAudioState } from '@/frontend/shared/chat-audio/player';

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
    load: async () => true,
    play: async () => {},
    pause: () => {},
    seek: () => {},
    setSpeed: () => {},
    stop: () => {},
    sync: () => {},
    dispose: () => {},
  };
  return {
    controller,
    set(next: Partial<ChatAudioState>) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
    subscribers: () => listeners.size,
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
    },
  };
});

vi.mock('@/frontend/shared/chat-audio/player', () => ({
  chatAudioPlayer: async () => native.controller,
}));

import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { ChatAudioFloat } from '@/frontend/ui/chat-audio/chat-audio-bar';

const META_KEY = 'roy.chat-audio.track';

beforeEach(() => {
  native.reset();
  sessionStorage.clear();
  (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor = {
    isNativePlatform: () => true,
  };
});

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('the Android reattach (ADR-0254)', () => {
  function storeClip(): void {
    sessionStorage.setItem(
      META_KEY,
      JSON.stringify({
        attachment: {
          id: 'v-1',
          fileName: 'voice.wav',
          mimeType: 'audio/wav',
          byteSize: 960_000,
        },
        conversationId: 'c-1',
        messageId: 'm-1',
        threadTitle: 'نور',
        kind: 'voice',
        mine: true,
      })
    );
  }

  it('shows the paused clip the service still holds after a reload', async () => {
    native.set({
      status: 'paused',
      id: 'v-1',
      title: 'voice.wav',
      position: 12,
      duration: 30,
      loaded: true,
    });
    storeClip();

    render(
      <ChatAudioProvider>
        <ChatAudioFloat />
      </ChatAudioProvider>
    );

    expect(await screen.findByRole('button', { name: 'إغلاق المشغّل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'العودة إلى الرسالة: نور' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toHaveAttribute(
      'aria-valuetext',
      '0:12 / 0:30'
    );
  });

  it('adopts a clip whose service answered idle first', async () => {
    storeClip();

    render(
      <ChatAudioProvider>
        <ChatAudioFloat />
      </ChatAudioProvider>
    );

    await waitFor(() => expect(native.subscribers()).toBe(1));
    native.set({
      status: 'paused',
      id: 'v-1',
      title: 'voice.wav',
      position: 4,
      duration: 30,
      loaded: true,
    });

    expect(await screen.findByRole('button', { name: 'إغلاق المشغّل' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toHaveAttribute(
      'aria-valuetext',
      '0:04 / 0:30'
    );
  });

  it('stays closed for a service clip the chat player did not start', async () => {
    native.set({
      status: 'playing',
      id: 'other',
      title: 'viewer.mp3',
      position: 1,
      duration: 30,
      loaded: true,
    });
    storeClip();

    render(
      <ChatAudioProvider>
        <ChatAudioFloat />
      </ChatAudioProvider>
    );

    await waitFor(() => expect(native.controller.getState().id).toBe('other'));
    expect(screen.queryByRole('button', { name: 'إغلاق المشغّل' })).toBeNull();
  });
});
