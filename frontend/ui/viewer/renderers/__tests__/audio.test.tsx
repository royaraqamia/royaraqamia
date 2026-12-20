import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import {
  readMediaProgress,
  resetMediaProgress,
  writeMediaProgress,
} from '@/frontend/shared/media-progress';
import { ViewerAudio, type ViewerAudioQueueItem } from '../audio';

type FakeAudio = HTMLAudioElement & { __duration?: number; __time?: number; __paused?: boolean };

let playSpy: ReturnType<typeof vi.spyOn>;
let pauseSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetMediaProgress();
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    configurable: true,
    get(this: FakeAudio) {
      return this.__duration ?? 120;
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
    this.__paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: FakeAudio
  ) {
    this.__paused = true;
    this.dispatchEvent(new Event('pause'));
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetMediaProgress();
  delete (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
  delete (navigator as { mediaSession?: unknown }).mediaSession;
});

function renderAudio(overrides: Partial<Parameters<typeof ViewerAudio>[0]> = {}) {
  const onSelectQueue = vi.fn();
  const onError = vi.fn();
  const view = render(
    <ViewerAudio
      id="clip-1"
      url="https://cdn.test/clip.mp3"
      name="clip.mp3"
      onSelectQueue={onSelectQueue}
      onError={onError}
      {...overrides}
    />
  );
  const audio = view.container.querySelector('audio') as FakeAudio;
  return { ...view, audio, onSelectQueue, onError };
}

function loadAudio(audio: FakeAudio, duration = 120) {
  audio.__duration = duration;
  act(() => {
    fireEvent.loadedMetadata(audio);
  });
}

describe('ViewerAudio', () => {
  it('shows the queue, switches clips and auto-advances at the end', async () => {
    const queue: ViewerAudioQueueItem[] = [
      { id: 'clip-1', fileName: 'one.mp3', galleryIndex: 0 },
      { id: 'clip-2', fileName: 'two.mp3', galleryIndex: 2 },
    ];
    const { audio, onSelectQueue } = renderAudio({ queue });
    loadAudio(audio);

    const list = await screen.findByRole('region', { name: 'قائمة التشغيل' });
    expect(list).toHaveTextContent('1 من 2');
    expect(screen.getByRole('button', { name: 'two.mp3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'المقطع السابق' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'المقطع التالي' }));
    expect(onSelectQueue).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole('button', { name: 'two.mp3' }));
    expect(onSelectQueue).toHaveBeenCalledWith(2);

    audio.__time = 120;
    act(() => {
      fireEvent.ended(audio);
    });
    expect(readMediaProgress('clip-1')).toMatchObject({ completed: true });
    expect(onSelectQueue).toHaveBeenLastCalledWith(2);
  });

  it('shows a transcript when one is available', () => {
    renderAudio({ transcript: 'مرحباً بكم في الرسالة الصوتية' });
    const toggle = screen.getByRole('button', { name: 'عرض النص' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('مرحباً بكم في الرسالة الصوتية')).toBeNull();

    fireEvent.click(toggle);
    expect(screen.getByText('مرحباً بكم في الرسالة الصوتية')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إخفاء النص' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('resumes a saved position, persists progress and toggles played state', async () => {
    writeMediaProgress('clip-1', {
      positionMs: 45_000,
      durationMs: 120_000,
      completed: false,
      updatedAt: 1,
    });
    const { audio } = renderAudio();
    loadAudio(audio);
    expect(audio.__time).toBe(45);
    expect(screen.getByText('0:45 / 2:00')).toBeInTheDocument();

    const played = screen.getByRole('button', { name: 'تعليم كمستمع' });
    expect(played).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(played);
    expect(readMediaProgress('clip-1')?.completed).toBe(true);
    expect(audio.__time).toBe(45);
    expect(await screen.findByRole('button', { name: 'تعليم كغير مستمع' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تعليم كغير مستمع' }));
    expect(readMediaProgress('clip-1')?.completed).toBe(false);
    expect(audio.__time).toBe(0);
  });

  it('registers Media Session play, pause and seek handlers', async () => {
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

    const { audio } = renderAudio();
    loadAudio(audio);

    expect(session.metadata?.title).toBe('clip.mp3');
    expect(handlers.get('play')).toBeTypeOf('function');
    expect(handlers.get('pause')).toBeTypeOf('function');
    expect(handlers.get('seekbackward')).toBeTypeOf('function');
    expect(handlers.get('seekforward')).toBeTypeOf('function');
    expect(handlers.get('seekto')).toBeTypeOf('function');

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'إيقاف مؤقت' }));
    expect(pauseSpy).toHaveBeenCalled();

    act(() => {
      handlers.get('seekforward')?.({ seekOffset: 10 });
    });
    expect(audio.__time).toBe(10);
    act(() => {
      handlers.get('seekto')?.({ seekTime: 40 });
    });
    expect(audio.__time).toBe(40);
    act(() => {
      handlers.get('seekbackward')?.({ seekOffset: 10 });
    });
    expect(audio.__time).toBe(30);
  });

  it('arms a sleep timer that pauses the active player', async () => {
    vi.useFakeTimers();
    try {
      const { audio } = renderAudio();
      audio.__duration = 120;
      fireEvent.loadedMetadata(audio);
      fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
      fireEvent.change(screen.getByRole('combobox', { name: 'مؤقت النوم' }), {
        target: { value: '5' },
      });
      expect(pauseSpy).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(pauseSpy).toHaveBeenCalled();
      expect(screen.getByRole('combobox', { name: 'مؤقت النوم' })).toHaveValue('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips ±10s with the transport controls', async () => {
    const { audio } = renderAudio();
    loadAudio(audio);
    audio.__time = 30;
    act(() => {
      fireEvent.timeUpdate(audio);
    });
    fireEvent.click(screen.getByRole('button', { name: 'رجوع 10 ثوانٍ' }));
    expect(audio.__time).toBe(20);
    fireEvent.click(screen.getByRole('button', { name: 'تقدّم 10 ثوانٍ' }));
    expect(audio.__time).toBe(30);
  });
});
