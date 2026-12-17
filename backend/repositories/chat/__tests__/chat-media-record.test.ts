import { describe, expect, it } from 'vitest';

import {
  decodeStoredChatMedia,
  encodeStoredChatMedia,
} from '@/backend/repositories/chat/chat-media-record';
import type { ChatMedia } from '@/shared/contracts/chat-media';

const image: ChatMedia = {
  kind: 'image',
  url: '/api/chats/media?conversationId=c-1&path=a.png',
  mimeType: 'image/png',
  fileName: 'a.png',
  byteSize: 10,
};

const audio: ChatMedia = {
  kind: 'audio',
  url: '/api/chats/media?conversationId=c-1&path=b.mp3',
  mimeType: 'audio/mpeg',
  fileName: 'b.mp3',
  byteSize: 20,
};

describe('chat media record', () => {
  it('reads a legacy single descriptor as a one-item list', () => {
    expect(decodeStoredChatMedia(image)).toEqual([image]);
  });

  it('reads the wrapper form back as the list', () => {
    expect(decodeStoredChatMedia({ items: [image, audio] })).toEqual([image, audio]);
  });

  it('drops malformed entries and caps the list at four', () => {
    const many = [1, 2, 3, 4, 5].map((index) => ({ ...image, url: `/m/${index}` }));
    expect(decodeStoredChatMedia({ items: [...many, { kind: 'bogus' }] })).toHaveLength(4);
    expect(decodeStoredChatMedia({ items: [{ kind: 'bogus' }] })).toBeNull();
    expect(decodeStoredChatMedia(null)).toBeNull();
  });

  it('writes one descriptor directly and a list in the wrapper the column allows', () => {
    expect(encodeStoredChatMedia([image])).toEqual(image);
    expect(encodeStoredChatMedia([image, audio])).toEqual({ items: [image, audio] });
    expect(encodeStoredChatMedia([])).toBeNull();
    expect(encodeStoredChatMedia(null)).toBeNull();
  });
});
