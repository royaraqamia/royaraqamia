import { describe, expect, it } from 'vitest';

import { chatMediaFileName, type ChatMedia } from '@/shared/contracts/chat-media';

const CHAT_MEDIA_URL = '/api/chats/media?conversationId=c-1&path=one.png';

const media = (kind: ChatMedia['kind'], mimeType: string): ChatMedia => ({
  kind,
  url: CHAT_MEDIA_URL,
  mimeType,
});

describe('chatMediaFileName', () => {
  it('names each generated file with an extension matching its exact MIME', () => {
    expect(chatMediaFileName(media('image', 'image/webp'))).toBe('صورة منشأة.webp');
    expect(chatMediaFileName(media('image', 'IMAGE/JPEG; charset=binary'))).toBe('صورة منشأة.jpg');
    expect(chatMediaFileName(media('video', 'video/mp4'))).toBe('فيديو منشأ.mp4');
  });

  it('never gives an unlisted format a renderable extension', () => {
    expect(chatMediaFileName(media('image', 'image/svg+xml'))).toBe('صورة منشأة.bin');
  });
});
