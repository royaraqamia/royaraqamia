import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { VoiceRecordingPreview } from '@/frontend/ui/chats/voice-recording-preview';

function clip(): File {
  return new File([new Uint8Array(44)], 'voice-note.wav', { type: 'audio/wav' });
}

describe('VoiceRecordingPreview', () => {
  it('names the clip and its length before anything is heard', () => {
    render(<VoiceRecordingPreview file={clip()} durationMs={5_000} onDiscard={() => undefined} />);

    expect(screen.getByRole('group', { name: 'معاينة التسجيل' })).toBeTruthy();
    expect(screen.getByText('0:05')).toBeTruthy();
  });

  it('throws the clip away from the bin', () => {
    const onDiscard = vi.fn();
    render(<VoiceRecordingPreview file={clip()} durationMs={5_000} onDiscard={onDiscard} />);

    fireEvent.click(screen.getByRole('button', { name: 'إزالة التسجيل' }));

    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('offers play, a seekable waveform and the clip once it is sent', () => {
    render(<VoiceRecordingPreview file={clip()} durationMs={5_000} onDiscard={() => undefined} />);

    expect(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toBeTruthy();
  });
});
