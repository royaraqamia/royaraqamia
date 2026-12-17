import { describe, expect, it } from 'vitest';

import {
  chatMediaFileName,
  chatMediaList,
  chatMediaLocation,
  type ChatMedia,
} from '@/shared/contracts/chat-media';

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

  it('names audio and generic files, and keeps a provider file name', () => {
    expect(chatMediaFileName(media('audio', 'audio/mpeg'))).toBe('تسجيل صوتي منشأ.mp3');
    expect(chatMediaFileName(media('file', 'application/pdf'))).toBe('ملف منشأ.pdf');
    expect(chatMediaFileName({ ...media('file', 'application/pdf'), fileName: 'تقرير.pdf' })).toBe(
      'تقرير.pdf'
    );
  });

  it('normalizes legacy single descriptors and an array to a bounded list', () => {
    const one = media('image', 'image/png');
    expect(chatMediaList(one)).toEqual([one]);
    expect(chatMediaList([one, media('audio', 'audio/mpeg')])).toHaveLength(2);
    expect(chatMediaList(Array.from({ length: 6 }, () => one))).toHaveLength(4);
    expect(chatMediaList({ kind: 'bogus' })).toEqual([]);
    expect(chatMediaList(null)).toEqual([]);
  });

  it('reads the generated media route coordinates', () => {
    expect(
      chatMediaLocation('/api/chats/media?conversationId=c-1&path=c-1/generated/a.mp3')
    ).toEqual({ conversationId: 'c-1', path: 'c-1/generated/a.mp3' });
  });
});
