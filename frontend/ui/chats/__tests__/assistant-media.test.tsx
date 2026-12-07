import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import type { ChatMedia } from '@/shared/contracts/chat-media';
import { AssistantMedia } from '../assistant-media';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const media = (kind: ChatMedia['kind'], mimeType: string, id: string): ChatMedia => ({
  kind,
  mimeType,
  url: `/api/chats/media?conversationId=c-1&path=${id}`,
});

describe('AssistantMedia', () => {
  it('opens a generated picture in the shared reader with its toolbar', async () => {
    render(<AssistantMedia media={media('image', 'image/png', 'one.png')} />);

    fireEvent.click(screen.getByRole('button', { name: /صورة منشأة\.png/ }));

    const viewer = await screen.findByRole('dialog', { name: 'صورة منشأة.png' });
    expect(within(viewer).getByRole('button', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });

  it('opens a generated clip in the same reader', async () => {
    render(<AssistantMedia media={media('video', 'video/mp4', 'clip.mp4')} />);

    fireEvent.click(screen.getByRole('button', { name: /فيديو منشأ\.mp4/ }));

    const viewer = await screen.findByRole('dialog', { name: 'فيديو منشأ.mp4' });
    expect(within(viewer).getByRole('button', { name: 'تنزيل' })).toBeInTheDocument();
  });

  it("swipes between the answer's generated pictures, not a second gallery", async () => {
    const first = media('image', 'image/webp', 'first.webp');
    const second = media('image', 'image/png', 'second.png');
    render(<AssistantMedia media={first} gallery={[first, second]} />);

    fireEvent.click(screen.getByRole('button', { name: /صورة منشأة\.webp/ }));
    const viewer = await screen.findByRole('dialog', { name: 'صورة منشأة.webp' });
    expect(within(viewer).getByText('1 من 2')).toBeInTheDocument();

    fireEvent.click(within(viewer).getByRole('button', { name: 'التالي' }));

    expect(await screen.findByRole('dialog', { name: 'صورة منشأة.png' })).toBeInTheDocument();
  });
});
