import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ChatAttachButton } from '@/frontend/ui/chats/chat-attach-control';
import { ChatCameraCapture } from '@/frontend/ui/chats/chat-camera-capture';
import { ChatLocationCard } from '@/frontend/ui/chats/chat-location-card';
import { ChatLocationDialog } from '@/frontend/ui/chats/chat-location-dialog';

const CAMERA_LABELS = {
  title: 'الكاميرا',
  capture: 'التقاط صورة',
  close: 'إغلاق الكاميرا',
  flip: 'تبديل الكاميرا',
  flashOn: 'تشغيل الضوء',
  flashOff: 'إطفاء الضوء',
  starting: 'جاري تشغيل الكاميرا...',
  denied: 'لم تسمح بالوصول إلى الكاميرا.',
  unavailable: 'لا توجد كاميرا متاحة على هذا الجهاز.',
  failed: 'تعذّر تشغيل الكاميرا.',
  retry: 'إعادة المحاولة',
};

const LOCATION_LABELS = {
  title: 'إرسال الموقع',
  locating: 'جاري تحديد موقعك...',
  send: 'إرسال الموقع',
  sending: 'جاري إرسال الموقع...',
  accuracy: 'الدقة ±{meters} م',
  denied: 'لم تسمح بالوصول إلى موقعك.',
  unavailable: 'تعذّر تحديد موقعك الآن.',
  timeout: 'استغرق تحديد الموقع وقتاً طويلاً.',
  retry: 'إعادة المحاولة',
  preview: 'معاينة الموقع على الخريطة',
  cancel: 'إلغاء',
};

const point = { latitude: 33.51381, longitude: 36.27653, accuracy: 12 };

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the attachment sheet (ADR-0267)', () => {
  it('opens the camera and the picker, and hides the location door without a thread', async () => {
    render(<ChatAttachButton onAddFiles={() => undefined} disabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'إرفاق ملف' }));

    expect(await screen.findByRole('button', { name: 'الكاميرا' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'الصُّور والملفَّات' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'الموقع' })).toBeNull();
  });

  it('shows the location door when the surface can send a point', async () => {
    render(
      <ChatAttachButton
        onAddFiles={() => undefined}
        onSendLocation={() => true}
        conversationId="c-1"
        disabled={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'إرفاق ملف' }));

    expect(await screen.findByRole('button', { name: 'الموقع' })).toBeTruthy();
  });
});

describe('the camera (ADR-0267)', () => {
  it('turns a frame into a JPEG and hands it to the composer', async () => {
    const track = {
      stop: vi.fn(),
      getCapabilities: () => ({}),
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [track],
          getVideoTracks: () => [track],
        })),
      },
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'play', {
      configurable: true,
      value: vi.fn(async () => undefined),
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      get: () => 1600,
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
      configurable: true,
      get: () => 900,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['jpeg'], { type: 'image/jpeg' }));
    });
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:shot'),
      revokeObjectURL: vi.fn(),
    });

    const onCapture = vi.fn();
    render(
      <ChatCameraCapture
        open
        onOpenChange={() => undefined}
        labels={CAMERA_LABELS}
        onCapture={onCapture}
      />
    );

    const shutter = await screen.findByRole('button', { name: 'التقاط صورة' });
    await waitFor(() => expect((shutter as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(shutter);

    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));
    const file = onCapture.mock.calls[0]?.[0] as File | undefined;
    expect(file?.type).toBe('image/jpeg');
    expect(file?.name).toMatch(/^camera-\d+\.jpg$/);
  });

  it('says why the camera did not open', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          throw new DOMException('denied', 'NotAllowedError');
        }),
      },
    });

    render(
      <ChatCameraCapture
        open
        onOpenChange={() => undefined}
        labels={CAMERA_LABELS}
        onCapture={() => undefined}
      />
    );

    expect(await screen.findByText('لم تسمح بالوصول إلى الكاميرا.')).toBeTruthy();
  });
});

describe('the location dialog (ADR-0267)', () => {
  function stubGeolocation(answer: GeolocationPosition | GeolocationPositionError) {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          success: (position: GeolocationPosition) => void,
          failure: (error: GeolocationPositionError) => void
        ) => {
          if ('coords' in answer) success(answer);
          else failure(answer);
        },
      },
    });
  }

  it('previews the point and sends it on a tap', async () => {
    stubGeolocation({
      coords: { latitude: 33.51381, longitude: 36.27653, accuracy: 12 } as GeolocationCoordinates,
      timestamp: Date.now(),
    } as GeolocationPosition);
    const onSend = vi.fn(async () => true);
    const onOpenChange = vi.fn();

    render(
      <ChatLocationDialog
        open
        onOpenChange={onOpenChange}
        conversationId="c-1"
        labels={LOCATION_LABELS}
        onSend={onSend}
      />
    );

    const send = await screen.findByRole('button', { name: 'إرسال الموقع' });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText('الدقة ±12 م')).toBeTruthy();
    const image = screen.getByRole('img');
    expect(image.getAttribute('src')).toContain('latitude=33.51381');

    fireEvent.click(send);

    await waitFor(() => expect(onSend).toHaveBeenCalledWith(point));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('names a refused permission instead of pretending to locate', async () => {
    stubGeolocation({
      code: 1,
      message: 'denied',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } as GeolocationPositionError);

    render(
      <ChatLocationDialog
        open
        onOpenChange={() => undefined}
        conversationId="c-1"
        labels={LOCATION_LABELS}
        onSend={() => true}
      />
    );

    expect(await screen.findByText('لم تسمح بالوصول إلى موقعك.')).toBeTruthy();
  });
});

describe('the location card (ADR-0267)', () => {
  it('draws the map of the message and hands the point to the maps app', () => {
    render(
      <ChatLocationCard
        conversationId="c-1"
        messageId="m-1"
        location={{ latitude: 33.51381, longitude: 36.27653, label: 'دمشق' }}
        mine={false}
      />
    );

    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toContain('google.com/maps');
    expect(link.getAttribute('href')).toContain('33.51381,36.27653');
    expect(screen.getByText('دمشق')).toBeTruthy();
    expect(screen.getByRole('img').getAttribute('src')).toContain('messageId=m-1');
    expect(screen.getByText(/Powered by Geoapify/)).toBeTruthy();
  });

  it('keeps the coordinates and the door when the map cannot load', () => {
    render(
      <ChatLocationCard
        conversationId="c-1"
        messageId="m-1"
        location={{ latitude: 33.51381, longitude: 36.27653 }}
        mine
      />
    );

    fireEvent.error(screen.getByRole('img'));

    expect(screen.getByText('تعذّر عرض الخريطة')).toBeTruthy();
    expect(screen.getByText('33.51381, 36.27653')).toBeTruthy();
    expect(screen.getByRole('link')).toBeTruthy();
  });

  it('loads the map through the live origin with the bundle credential', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(['map'], { type: 'image/png' }),
    }));
    vi.stubGlobal('fetch', fetch);
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:map'),
      revokeObjectURL: vi.fn(),
    });

    render(
      <ChatLocationCard
        conversationId="c-1"
        messageId="m-1"
        location={{ latitude: 33.51381, longitude: 36.27653, label: 'دمشق' }}
        mine={false}
      />
    );

    const image = await screen.findByRole('img');
    expect(image.getAttribute('src')).toBe('blob:map');
    expect(fetch).toHaveBeenCalledWith(
      'https://royaraqamia.com/api/chats/locations/map?conversationId=c-1&messageId=m-1',
      expect.objectContaining({ cache: 'no-store' })
    );
  });
});
