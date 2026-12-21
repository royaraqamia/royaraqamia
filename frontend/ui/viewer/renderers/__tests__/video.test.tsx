import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const frames = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock('../video-frames', () => ({ captureVideoFrame: frames.capture }));

const native = vi.hoisted(() => ({ chatAudioPlayer: vi.fn() }));
vi.mock('@/frontend/shared/chat-audio/player', () => ({
  chatAudioPlayer: native.chatAudioPlayer,
}));

import {
  readMediaProgress,
  resetMediaProgress,
  writeMediaProgress,
} from '@/frontend/shared/media-progress';
import type { FileViewerTextTrack } from '@/shared/contracts/file-viewer';
import { ViewerVideo } from '../video';

type FakeVideo = HTMLVideoElement & {
  __duration?: number;
  __time?: number;
  __textTracks?: {
    length: number;
    [index: number]: { mode: string; label: string; language: string };
  };
};

function fakeTracks(): NonNullable<FakeVideo['__textTracks']> {
  const list: NonNullable<FakeVideo['__textTracks']> = {
    length: 2,
    0: { mode: 'disabled', label: 'العربية', language: 'ar' },
    1: { mode: 'disabled', label: 'English', language: 'en' },
  };
  return list;
}

let playSpy: ReturnType<typeof vi.spyOn>;
let pauseSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetMediaProgress();
  frames.capture.mockReset();
  frames.capture.mockResolvedValue('data:image/jpeg;base64,frame');
  native.chatAudioPlayer.mockReset();

  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    configurable: true,
    get(this: FakeVideo) {
      return this.__duration ?? 120;
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get(this: FakeVideo) {
      return this.__time ?? 0;
    },
    set(this: FakeVideo, value: number) {
      this.__time = Number(value);
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'buffered', {
    configurable: true,
    get() {
      return { length: 0, start: () => 0, end: () => 0 };
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'textTracks', {
    configurable: true,
    get(this: FakeVideo) {
      return this.__textTracks ?? { length: 0 };
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
    configurable: true,
    get(this: HTMLMediaElement & { __paused?: boolean }) {
      return this.__paused ?? true;
    },
  });
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement & { __paused?: boolean }
  ) {
    this.__paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement & { __paused?: boolean }
  ) {
    this.__paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetMediaProgress();
});

function renderVideo(overrides: Partial<Parameters<typeof ViewerVideo>[0]> = {}) {
  const onError = vi.fn();
  const view = render(
    <ViewerVideo
      id="video-1"
      url="https://cdn.test/clip.mp4"
      name="clip.mp4"
      onError={onError}
      {...overrides}
    />
  );
  const video = view.container.querySelector('video') as FakeVideo;
  return { ...view, video, onError };
}

function loadMetadata(video: FakeVideo, duration = 120) {
  video.__duration = duration;
  act(() => {
    fireEvent.loadedMetadata(video);
  });
}

async function openPlayerOptions(): Promise<HTMLElement> {
  const trigger = screen.getByRole('button', { name: 'خيارات المشغّل' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.pointerUp(trigger, { button: 0 });
  return await screen.findByRole('menu');
}

describe('ViewerVideo', () => {
  it('draws the custom transport, speed, mute and completed/resume controls', async () => {
    const { video } = renderVideo();
    expect(video).toBeInTheDocument();
    loadMetadata(video);

    expect(await screen.findByRole('button', { name: 'تشغيل' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'شريط تقدّم الفيديو' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'رجوع 10 ثوانٍ' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تقدّم 10 ثوانٍ' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'كتم الصوت' })).toBeInTheDocument();
    expect(screen.getByText('0:00 / 2:00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    expect(await screen.findByRole('button', { name: 'إيقاف مؤقت' })).toBeInTheDocument();

    video.__time = 20;
    act(() => {
      fireEvent.timeUpdate(video);
    });
    expect(screen.getByText('0:20 / 2:00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'إيقاف مؤقت' }));
    expect(pauseSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'كتم الصوت' }));
    expect(video.muted).toBe(true);
    expect(screen.getByRole('button', { name: 'إلغاء كتم الصوت' })).toBeInTheDocument();

    await openPlayerOptions();
    fireEvent.click(screen.getByRole('menuitemradio', { name: '1.5x' }));
    expect(video.playbackRate).toBe(1.5);
  });

  it('offers subtitle track selection when the file carries tracks', async () => {
    const tracks: FileViewerTextTrack[] = [
      { src: 'https://cdn.test/ar.vtt', label: 'العربية', language: 'ar', default: true },
      { src: 'https://cdn.test/en.vtt', label: 'English', language: 'en' },
    ];
    const { video } = renderVideo({ tracks });
    video.__textTracks = fakeTracks();
    loadMetadata(video);

    await waitFor(() => expect(video.__textTracks![0]!.mode).toBe('showing'));
    expect(video.__textTracks![1]!.mode).toBe('disabled');
    const menu = await openPlayerOptions();
    expect(within(menu).getByRole('menuitemradio', { name: 'English' })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'English' }));
    expect(video.__textTracks![0]!.mode).toBe('disabled');
    expect(video.__textTracks![1]!.mode).toBe('showing');

    const reopened = await openPlayerOptions();
    fireEvent.click(within(reopened).getByRole('menuitemradio', { name: 'إيقاف' }));
    expect(video.__textTracks![0]!.mode).toBe('disabled');
    expect(video.__textTracks![1]!.mode).toBe('disabled');
  });

  it('scrubs the timeline with a hover frame preview and keyboard seeking', async () => {
    const { video } = renderVideo();
    loadMetadata(video);
    const slider = await screen.findByRole('slider', { name: 'شريط تقدّم الفيديو' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 24,
      right: 200,
      bottom: 24,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerMove(slider, { clientX: 100 });
    await waitFor(() =>
      expect(frames.capture).toHaveBeenCalledWith('video-1', 'https://cdn.test/clip.mp4', 60_000)
    );
    expect(await screen.findByText('1:00')).toBeInTheDocument();
    await waitFor(() =>
      expect(document.querySelector('img[src="data:image/jpeg;base64,frame"]')).toBeInTheDocument()
    );

    fireEvent.pointerDown(slider, { clientX: 100, pointerId: 1 });
    expect(video.__time).toBe(60);
    expect(screen.getByText('1:00 / 2:00')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(video.__time).toBe(65);
    fireEvent.keyDown(slider, { key: 'End' });
    expect(video.__time).toBe(120);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(video.__time).toBe(0);
  });

  it('seeks ±10s on double-tap side zones and the skip buttons', async () => {
    const { video, container } = renderVideo();
    loadMetadata(video);
    video.__time = 30;
    act(() => {
      fireEvent.timeUpdate(video);
    });

    const stage = container.querySelector<HTMLElement>('[data-video-stage]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 300,
      height: 200,
      right: 300,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 10, clientY: 100 }] });
    now += 100;
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 12, clientY: 100 }] });
    expect(video.__time).toBe(20);
    expect(screen.getByText('رجوع 10 ثوانٍ')).toBeInTheDocument();

    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 290, clientY: 100 }] });
    now += 100;
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 288, clientY: 100 }] });
    expect(video.__time).toBe(30);

    fireEvent.click(screen.getByRole('button', { name: 'تقدّم 10 ثوانٍ' }));
    expect(video.__time).toBe(40);
    fireEvent.click(screen.getByRole('button', { name: 'رجوع 10 ثوانٍ' }));
    expect(video.__time).toBe(30);
  });

  it('resumes a saved position and remembers a finished clip', async () => {
    writeMediaProgress('resume-1', {
      positionMs: 45_000,
      durationMs: 120_000,
      completed: false,
      updatedAt: 1,
    });
    const first = renderVideo({ id: 'resume-1' });
    loadMetadata(first.video, 120);
    expect(first.video.__time).toBe(45);

    first.video.__time = 120;
    act(() => {
      fireEvent.ended(first.video);
    });
    expect(readMediaProgress('resume-1')).toMatchObject({
      completed: true,
      positionMs: 0,
    });
    expect(screen.getByText('تمت المشاهدة')).toBeInTheDocument();
    first.unmount();

    const second = renderVideo({ id: 'resume-1' });
    loadMetadata(second.video, 120);
    expect(second.video.__time ?? 0).toBe(0);
    expect(screen.getByText('تمت المشاهدة')).toBeInTheDocument();
  });

  it('refreshes an expiring signed URL and resumes from the same position', async () => {
    const resolveUrl = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValue('https://cdn.test/fresh.mp4');
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { video } = renderVideo({ id: 'refresh-1', resolveUrl });
    loadMetadata(video);
    video.__time = 30;
    act(() => {
      fireEvent.timeUpdate(video);
    });

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    now += 50_000;
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(resolveUrl).toHaveBeenCalled());
    await waitFor(() => expect(video.src).toContain('fresh.mp4'));
    expect(visibility).toHaveBeenCalled();

    loadMetadata(video);
    expect(video.__time).toBe(30);
  });

  it('shows picture-in-picture and background audio only where supported', async () => {
    const requestPictureInPicture = vi.fn(async () => {
      document.dispatchEvent(new Event('enterpictureinpicture'));
      fireEvent(document.querySelector('video')!, new Event('enterpictureinpicture'));
      return {} as PictureInPictureWindow;
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', {
      configurable: true,
      value: requestPictureInPicture,
    });
    const exitPictureInPicture = vi.fn(async () => undefined);
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'exitPictureInPicture', {
      configurable: true,
      value: exitPictureInPicture,
    });
    Object.defineProperty(document, 'pictureInPictureElement', {
      configurable: true,
      get: () => null,
    });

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

    const { video } = renderVideo();
    loadMetadata(video);

    await openPlayerOptions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'صورة داخل صورة' }));
    await waitFor(() => expect(requestPictureInPicture).toHaveBeenCalled());
    const reopened = await openPlayerOptions();
    fireEvent.click(within(reopened).getByRole('menuitem', { name: 'إغلاق الصورة داخل الصورة' }));
    await waitFor(() => expect(exitPictureInPicture).toHaveBeenCalled());

    expect(session.metadata?.title).toBe('clip.mp4');
    expect(handlers.get('play')).toBeTypeOf('function');
    expect(handlers.get('pause')).toBeTypeOf('function');
    expect(handlers.get('seekbackward')).toBeTypeOf('function');
    expect(handlers.get('seekforward')).toBeTypeOf('function');
    expect(handlers.get('seekto')).toBeTypeOf('function');

    handlers.get('play')?.();
    expect(playSpy).toHaveBeenCalled();
    handlers.get('seekforward')?.();
    expect(video.__time).toBe(10);
    handlers.get('seekto')?.({ seekTime: 40 });
    expect(video.__time).toBe(40);

    const mediaMenu = await openPlayerOptions();
    fireEvent.click(within(mediaMenu).getByRole('menuitem', { name: 'الصوت فقط' }));
    expect(screen.getByText('الصوت فقط')).toBeInTheDocument();
    const audioMenu = await openPlayerOptions();
    fireEvent.click(within(audioMenu).getByRole('menuitem', { name: 'الصوت فقط' }));
    expect(screen.queryByText('الصوت فقط')).toBeNull();
  });

  it('hands audio-only playback to the native Android media path when available', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    const listeners = new Set<() => void>();
    let state = {
      status: 'paused',
      id: 'native-1',
      title: 'native-clip.mp4',
      position: 0,
      duration: 120,
      speed: 1,
      loaded: true,
    };
    const emit = () => listeners.forEach((listener) => listener());
    const player = {
      load: vi.fn(async () => true),
      play: vi.fn(async () => {
        state = { ...state, status: 'playing' };
        emit();
      }),
      pause: vi.fn(() => {
        state = { ...state, status: 'paused' };
        emit();
      }),
      seek: vi.fn((seconds: number) => {
        state = { ...state, position: seconds };
        emit();
      }),
      setSpeed: vi.fn(),
      stop: vi.fn(() => {
        state = { ...state, status: 'idle', loaded: false };
        emit();
      }),
      getState: () => state,
      subscribe: vi.fn((listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    };
    native.chatAudioPlayer.mockResolvedValue(player);
    const resolveUrl = vi.fn(async () => 'https://cdn.test/signed.mp4');

    const { video } = renderVideo({ id: 'native-1', resolveUrl });
    loadMetadata(video);

    await openPlayerOptions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'الصوت فقط' }));

    await waitFor(() =>
      expect(player.load).toHaveBeenCalledWith(
        [{ id: 'native-1', url: 'https://cdn.test/clip.mp4', title: 'clip.mp4' }],
        expect.any(Function)
      )
    );
    await waitFor(() => expect(player.play).toHaveBeenCalled());
    expect(video.paused).toBe(true);

    fireEvent.click(await screen.findByRole('button', { name: 'إيقاف مؤقت' }));
    expect(player.pause).toHaveBeenCalled();

    const menu = await openPlayerOptions();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'الصوت فقط' }));
    await waitFor(() => expect(player.stop).toHaveBeenCalled());
  });
});
