import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => '/community',
  useSearchParams: () => new URLSearchParams(),
}));

import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { audioFocusOwner, claimAudioFocus, resetAudioFocus } from '@/frontend/shared/audio-focus';
import { ChatAudioFloat } from '@/frontend/ui/chat-audio/chat-audio-bar';
import { VoiceNotePlayer } from '@/frontend/ui/chats/voice-note-player';
import type { ChatAttachment } from '@/shared/contracts/chat';

const VOICE: ChatAttachment = {
  id: 'v-1',
  fileName: 'voice.wav',
  mimeType: 'audio/wav',
  // 960,000 bytes at 16 kHz, 16-bit mono is 30 seconds.
  byteSize: 960_000,
};

function surface() {
  return (
    <ChatAudioProvider>
      <VoiceNotePlayer
        conversationId="c-1"
        attachment={VOICE}
        messageId="m-v-1"
        threadTitle="نور"
        mine
        label="تنزيل voice.wav"
        onDownload={() => {}}
        resolveUrl={async () => 'blob:voice'}
      />
      <ChatAudioFloat />
    </ChatAudioProvider>
  );
}

beforeEach(() => {
  resetAudioFocus();
  nav.push.mockReset();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    this.dispatchEvent(new Event('pause'));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the floating chat player', () => {
  it('appears once a note starts and closes the clip from its own button', async () => {
    render(surface());

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));

    const close = await screen.findByRole('button', { name: 'إغلاق المشغّل' });
    expect(screen.getByRole('button', { name: 'العودة إلى الرسالة: نور' })).toBeInTheDocument();
    expect(screen.getAllByText('0:00 / 0:30').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(close);

    expect(screen.queryByRole('button', { name: 'إغلاق المشغّل' })).toBeNull();
    expect(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' })).toBeInTheDocument();
  });

  it('takes the member back to the line that started the clip', async () => {
    render(surface());

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));
    fireEvent.click(await screen.findByRole('button', { name: 'العودة إلى الرسالة: نور' }));

    expect(nav.push).toHaveBeenCalledWith('/chats/c-1?message=m-v-1');
  });

  it('pauses when the recitation takes the sound, without losing the clip', async () => {
    render(surface());

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' }));
    await screen.findByRole('button', { name: 'إغلاق المشغّل' });

    act(() => claimAudioFocus('recitation'));

    expect(audioFocusOwner()).toBe('recitation');
    // The float steps aside for the recitation's bar; the bubble stays paused.
    expect(screen.queryByRole('button', { name: 'إغلاق المشغّل' })).toBeNull();
    expect(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' })).toBeInTheDocument();
  });
});
