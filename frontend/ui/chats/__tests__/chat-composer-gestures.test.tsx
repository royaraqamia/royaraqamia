import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const recorder = vi.hoisted(() => ({
  isRecording: false,
  isPaused: false,
  elapsedMs: 0,
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  reset: vi.fn(),
}));

const recorderOptions = vi.hoisted(() => ({
  current: null as {
    onFinished?: (file: File, reason: 'ready' | 'interrupted') => void;
  } | null,
}));

vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/frontend/state/chats/use-voice-recorder', () => ({
  useVoiceRecorder: (options: (typeof recorderOptions)['current']) => {
    recorderOptions.current = options;
    return {
      isPreparing: false,
      levels: [],
      error: null,
      ...recorder,
    };
  },
  VOICE_NOTE_MAX_MS: 60_000,
}));

import { ChatComposer } from '@/frontend/ui/chats/chat-composer';

/** A pointer event as the press tracker sees it: dispatched on `window`. */
function windowPointer(
  type: 'pointermove' | 'pointerup' | 'pointercancel',
  clientX: number,
  clientY = 10,
  pointerId = 7
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientX, clientY, pointerId });
  window.dispatchEvent(event);
}

function renderRow(onRecorded = vi.fn(), onRecovered = vi.fn()) {
  render(
    <ChatComposer
      value=""
      onValueChange={() => undefined}
      onSend={() => undefined}
      files={[]}
      onAddFiles={() => undefined}
      onRemoveFile={() => undefined}
      onRecorded={onRecorded}
      onRecovered={onRecovered}
      disabled={false}
      placeholder="اكتب رسالة"
      ariaLabel="نصّ الرسالة"
      sendLabel="إرسال"
      sendIcon={<span aria-hidden />}
      fieldLabels={{
        toolbar: 'تنسيق الرَّسالة',
        bold: 'عريض',
        italic: 'مائل',
        underline: 'تسطير',
        strike: 'يتوسطه خط',
        code: 'كود',
        link: 'رابط',
        linkPrompt: 'عنوان الرَّابط',
      }}
    />
  );
  return { onRecorded, onRecovered };
}

function renderComposer(onRecorded = vi.fn(), onRecovered = vi.fn()) {
  const spies = renderRow(onRecorded, onRecovered);
  return {
    ...spies,
    mic: screen.getByRole('button', { name: 'تسجيل رسالة صوتيَّة' }),
  };
}

function press(mic: HTMLElement, clientX = 10) {
  fireEvent.pointerDown(mic, { pointerId: 7, clientX, clientY: 10 });
}

describe('ChatComposer recording allowance', () => {
  function Composer({ maxDurationMs }: { maxDurationMs: number }) {
    return (
      <ChatComposer
        value=""
        onValueChange={() => undefined}
        onSend={() => undefined}
        files={[]}
        onAddFiles={() => undefined}
        onRemoveFile={() => undefined}
        onRecorded={() => undefined}
        maxDurationMs={maxDurationMs}
        disabled={false}
        placeholder="اكتب رسالة"
        ariaLabel="نصّ الرسالة"
        sendLabel="إرسال"
        sendIcon={<span aria-hidden />}
        fieldLabels={{
          toolbar: 'تنسيق الرَّسالة',
          bold: 'عريض',
          italic: 'مائل',
          underline: 'تسطير',
          strike: 'يتوسطه خط',
          code: 'كود',
          link: 'رابط',
          linkPrompt: 'عنوان الرَّابط',
        }}
      />
    );
  }

  beforeEach(() => {
    recorder.isRecording = false;
    recorder.elapsedMs = 0;
    recorder.stop.mockReset().mockResolvedValue(null);
  });

  it('stops into the preview at the allowance the thread passes', () => {
    recorder.isRecording = true;
    recorder.elapsedMs = 1_200;

    render(<Composer maxDurationMs={1_000} />);

    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps recording below the allowance', () => {
    recorder.isRecording = true;
    recorder.elapsedMs = 500;

    render(<Composer maxDurationMs={1_000} />);

    expect(recorder.stop).not.toHaveBeenCalled();
  });
});

describe('ChatComposer recording gesture', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    recorder.start.mockReset().mockResolvedValue(true);
    recorder.stop.mockReset().mockResolvedValue(null);
    recorder.cancel.mockReset();
    recorder.isRecording = false;
    recorder.elapsedMs = 0;
  });

  it('sends when the release stays on the press', () => {
    const { mic, onRecorded } = renderComposer();

    press(mic);
    windowPointer('pointerup', 12);

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it('throws the clip away when the release comes after an inward slide', () => {
    const { mic } = renderComposer();

    press(mic);
    // jsdom gives the microphone no box, so it reads as the row's left end —
    // the phone in RTL. The open side there is rightward.
    windowPointer('pointermove', 90);
    windowPointer('pointerup', 90);

    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('cancels toward the open side when the microphone is on the right', () => {
    const { mic } = renderComposer();
    vi.spyOn(mic, 'getBoundingClientRect').mockReturnValue({
      left: 900,
      top: 0,
      right: 944,
      bottom: 44,
      width: 44,
      height: 44,
      x: 900,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    press(mic, 950);
    windowPointer('pointermove', 870);
    windowPointer('pointerup', 870);

    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('sends when the slide points out of the row', () => {
    const { mic } = renderComposer();

    press(mic);
    // The microphone is at the left edge here, so outward is left, and a thumb
    // has only a few pixels before the screen ends.
    windowPointer('pointermove', 2);
    windowPointer('pointerup', 2);

    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores a second finger on the same press', () => {
    const { mic } = renderComposer();

    press(mic);
    // Inward would cancel, so a leaked second pointer would show up here.
    windowPointer('pointermove', 200, 10, 9);
    windowPointer('pointerup', 200, 10, 9);

    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(recorder.stop).not.toHaveBeenCalled();

    windowPointer('pointerup', 12);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it('locks hands-free on an upward slide and does not send on release', () => {
    const { mic } = renderComposer();

    press(mic);
    windowPointer('pointermove', 10, -120);
    windowPointer('pointerup', 10, -120);

    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('stops a locked clip into the preview, and only the preview sends it', async () => {
    const file = new File(['x'], 'voice-note.wav', { type: 'audio/wav' });
    recorder.stop.mockResolvedValue(file);
    recorder.isRecording = true;
    const { onRecorded } = renderRow();

    fireEvent.click(screen.getByRole('button', { name: 'تثبيت التسجيل' }));
    fireEvent.click(screen.getByRole('button', { name: 'إيقاف التسجيل' }));

    await waitFor(() => expect(screen.getByRole('group', { name: 'معاينة التسجيل' })).toBeTruthy());
    expect(onRecorded).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    expect(onRecorded).toHaveBeenCalledWith(file);
  });

  it('drops the preview from the bin without sending anything', async () => {
    recorder.stop.mockResolvedValue(new File(['x'], 'voice-note.wav', { type: 'audio/wav' }));
    recorder.isRecording = true;
    const { onRecorded } = renderRow();

    fireEvent.click(screen.getByRole('button', { name: 'تثبيت التسجيل' }));
    fireEvent.click(screen.getByRole('button', { name: 'إيقاف التسجيل' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'معاينة التسجيل' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'إزالة التسجيل' }));

    expect(screen.queryByRole('group', { name: 'معاينة التسجيل' })).toBeNull();
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it('measures the slide even when the release is the first event to move', () => {
    const { mic } = renderComposer();

    press(mic);
    windowPointer('pointerup', 90);

    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('keeps the clip when the browser cancels the pointer', async () => {
    recorder.stop.mockResolvedValue(new File(['x'], 'voice-note.wav', { type: 'audio/wav' }));
    const { mic, onRecorded, onRecovered } = renderComposer();

    press(mic);
    windowPointer('pointercancel', 10);

    expect(recorder.cancel).not.toHaveBeenCalled();
    // The permission promise resolves after the pointer is gone, so the stop is
    // the intent the press left behind.
    await waitFor(() => expect(recorder.stop).toHaveBeenCalledTimes(1));
    // The member never released, so the clip is staged, not sent.
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(1));
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it('stops listening once the gesture has ended', () => {
    const { mic } = renderComposer();

    press(mic);
    windowPointer('pointerup', 12);
    windowPointer('pointerup', 12);

    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it('opens a locked capture from a keyboard or screen-reader press', () => {
    const { mic } = renderComposer();

    // A button activated by Enter or an accessibility action fires `click`
    // with no pointer detail; that press cannot hold, so it starts locked.
    fireEvent.click(mic, { detail: 0 });

    expect(recorder.start).toHaveBeenCalledTimes(1);
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('sends a shell-ready clip and stages an interrupted one', () => {
    const { onRecorded, onRecovered } = renderComposer();
    const file = new File(['x'], 'voice-note.wav', { type: 'audio/wav' });

    act(() => recorderOptions.current?.onFinished?.(file, 'ready'));
    expect(onRecorded).toHaveBeenCalledWith(file);

    act(() => recorderOptions.current?.onFinished?.(file, 'interrupted'));
    expect(onRecovered).toHaveBeenCalledWith(file);
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });

  it('does not start twice when a pointer press is also followed by a click', () => {
    const { mic } = renderComposer();

    press(mic);
    fireEvent.click(mic, { detail: 1 });

    expect(recorder.start).toHaveBeenCalledTimes(1);
  });
});
