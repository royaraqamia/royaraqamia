import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ getChatAttachmentUrl: vi.fn() }));
const media = vi.hoisted(() => ({ cached: null as string | null }));
vi.mock('@/frontend/api/chats', () => ({ getChatAttachmentUrl: api.getChatAttachmentUrl }));
vi.mock('@/frontend/state/chats/use-attachment-media-url', () => ({
  useCachedAttachmentUrl: () => media.cached,
}));

import { ChatAudioCard } from '@/frontend/ui/chats/chat-audio-card';
import { VoiceNotePlayer } from '@/frontend/ui/chats/voice-note-player';
import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { resetMediaProgress } from '@/frontend/shared/media-progress';
import type { ChatAttachment } from '@/shared/contracts/chat';

type FakeAudio = HTMLAudioElement & { __duration?: number; __time?: number; __paused?: boolean };

const ATTACHMENT: ChatAttachment = {
  id: 'card-audio-1',
  fileName: 'tour.mp3',
  mimeType: 'audio/mpeg',
  byteSize: 200_000,
};

let playSpy: ReturnType<typeof vi.spyOn>;
let currentAudio: FakeAudio | null = null;

beforeEach(() => {
  media.cached = null;
  resetMediaProgress();
  api.getChatAttachmentUrl.mockReset();
  currentAudio = null;
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    configurable: true,
    get(this: FakeAudio) {
      return this.__duration ?? 60;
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
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: FakeAudio
  ) {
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
  delete (navigator as { mediaSession?: unknown }).mediaSession;
  delete (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
});

function renderCard(overrides: Partial<Parameters<typeof ChatAudioCard>[0]> = {}) {
  const view = render(
    <ChatAudioProvider>
      <ChatAudioCard
        conversationId="c-1"
        attachment={ATTACHMENT}
        messageId="m-1"
        threadTitle="نور"
        mine={false}
        resolveUrl={async () => 'blob:tour'}
        {...overrides}
      />
    </ChatAudioProvider>
  );
  return view;
}

describe('ChatAudioCard', () => {
  it('waits for the viewport before minting a URL or decoding audio', async () => {
    let intersect: (() => void) | null = null;
    class FakeObserver {
      root = null;
      rootMargin = '';
      thresholds = [];
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(node: Element) {
        intersect = () =>
          this.callback(
            [{ isIntersecting: true, target: node } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 220,
      height: 60,
      top: 2000,
      bottom: 2060,
      left: 0,
      right: 220,
      x: 0,
      y: 2000,
      toJSON: () => ({}),
    } as DOMRect);
    const resolveUrl = vi.fn(async () => 'blob:tour');
    renderCard({ resolveUrl });

    expect(resolveUrl).not.toHaveBeenCalled();
    expect(document.querySelector('audio')).not.toHaveAttribute('src');

    await act(async () => {
      intersect?.();
    });

    await waitFor(() => expect(resolveUrl).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(document.querySelector('audio')).toHaveAttribute('src', 'blob:tour')
    );
  });

  it('draws a cached device copy immediately without resolving again', async () => {
    media.cached = 'blob:cached-tour';
    const resolveUrl = vi.fn(async () => 'blob:network');
    renderCard({ resolveUrl });

    await waitFor(() =>
      expect(document.querySelector('audio')).toHaveAttribute('src', 'blob:cached-tour')
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(resolveUrl).not.toHaveBeenCalled();
  });

  it('keeps secondary controls in the shared menu without transcript or played items', async () => {
    const onDownload = vi.fn();
    renderCard({ onDownload });
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الملف الصوتي' }));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    expect(currentAudio).not.toBeNull();

    const audio = currentAudio!;
    audio.__duration = 60;
    act(() => {
      fireEvent.loadedMetadata(audio);
    });
    audio.__time = 30;
    act(() => {
      fireEvent.timeUpdate(audio);
    });

    expect(screen.queryByRole('button', { name: 'تقدّم 10 ثوانٍ' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'مؤقت النوم' })).toBeNull();

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف tour.mp3' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    expect(await screen.findByRole('menuitem', { name: 'حفظ' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'السرعة 1x' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'عرض النص' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'تعليم كمستمع' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'حفظ' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('adds open-player and speed actions to the voice note menu without removed items', async () => {
    const onOpen = vi.fn();
    const voice: ChatAttachment = {
      id: 'voice-1',
      fileName: 'voice.wav',
      mimeType: 'audio/wav',
      byteSize: 96_000,
    };
    render(
      <ChatAudioProvider>
        <VoiceNotePlayer
          conversationId="c-1"
          attachment={voice}
          messageId="m-voice"
          threadTitle="نور"
          mine
          resolveUrl={async () => 'blob:voice'}
          onOpen={onOpen}
        />
      </ChatAudioProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    const audio = currentAudio!;
    audio.__duration = 30;
    act(() => {
      fireEvent.loadedMetadata(audio);
    });
    audio.__time = 12;
    act(() => {
      fireEvent.timeUpdate(audio);
    });

    expect(screen.queryByRole('button', { name: 'تقدّم 10 ثوانٍ' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'مؤقت النوم' })).toBeNull();

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف رسالة صوتيَّة' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    expect(await screen.findByRole('menuitem', { name: 'فتح في المشغّل' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'فتح في المشغّل' }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    expect(await screen.findByRole('menuitem', { name: 'السرعة 1x' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'عرض النص' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'إخفاء النص' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'تعليم كمستمع' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'تعليم كغير مستمع' })).toBeNull();
  });
});
