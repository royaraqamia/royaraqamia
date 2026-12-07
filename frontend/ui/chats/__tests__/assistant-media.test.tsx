import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { CHAT_MEDIA_ALT, type ChatMedia } from '@/shared/contracts/chat-media';
import { AssistantMedia } from '../assistant-media';

const media = (kind: ChatMedia['kind'], mimeType: string): ChatMedia => ({
  kind,
  mimeType,
  url: `/api/chats/media?conversationId=c-1&path=one.${mimeType.split('/')[1]}`,
});

describe('AssistantMedia', () => {
  it("is a door into the surface's viewer for a generated picture", () => {
    const onOpen = vi.fn();
    render(<AssistantMedia media={media('image', 'image/png')} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole('button', { name: CHAT_MEDIA_ALT.image }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('is the same door for a generated clip', () => {
    const onOpen = vi.fn();
    render(<AssistantMedia media={media('video', 'video/mp4')} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole('button', { name: CHAT_MEDIA_ALT.video }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('still draws the inline preview when no surface offers a viewer', () => {
    render(<AssistantMedia media={media('image', 'image/png')} />);

    expect(screen.getByRole('img', { name: CHAT_MEDIA_ALT.image })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
