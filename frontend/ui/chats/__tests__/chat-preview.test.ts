import { describe, it, expect } from 'vitest';

import { lastLinePreview } from '@/frontend/ui/chats/chat-preview';

/** One last line, with the fields the list read projects. */
function line(overrides: {
  body?: string | null;
  mimeTypes?: string[] | null;
  hasAttachments?: boolean;
  hasLocation?: boolean;
  hasVisual?: boolean;
}) {
  return {
    body: overrides.body ?? null,
    senderKind: 'user' as const,
    createdAt: '2026-12-12T10:00:00.000Z',
    hasAttachments: overrides.hasAttachments ?? (overrides.mimeTypes?.length ?? 0) > 0,
    attachmentMimeTypes: overrides.mimeTypes,
    hasLocation: overrides.hasLocation,
    hasVisual: overrides.hasVisual,
  };
}

describe('the Chats row’s last line', () => {
  it('names one file by its own kind', () => {
    expect(lastLinePreview(line({ mimeTypes: ['image/png'] }))).toEqual({
      kind: 'image',
      text: 'صورة',
    });
    expect(lastLinePreview(line({ mimeTypes: ['video/mp4'] }))).toEqual({
      kind: 'video',
      text: 'فيديو',
    });
    expect(lastLinePreview(line({ mimeTypes: ['audio/wav'] }))).toEqual({
      kind: 'voice',
      text: 'رسالة صوتيَّة',
    });
    expect(lastLinePreview(line({ mimeTypes: ['audio/mpeg'] }))).toEqual({
      kind: 'audio',
      text: 'ملف صوتي',
    });
    expect(lastLinePreview(line({ mimeTypes: ['application/pdf'] }))).toEqual({
      kind: 'file',
      text: 'ملف',
    });
  });

  it('counts several files of one kind, with the dual as a word', () => {
    expect(lastLinePreview(line({ mimeTypes: ['image/png', 'image/jpeg'] }))).toEqual({
      kind: 'image',
      text: 'صورتان',
    });
    expect(lastLinePreview(line({ mimeTypes: ['image/png', 'image/jpeg', 'image/webp'] }))).toEqual(
      {
        kind: 'image',
        text: '3 صور',
      }
    );
    expect(lastLinePreview(line({ mimeTypes: ['application/pdf', 'application/zip'] }))).toEqual({
      kind: 'file',
      text: 'ملفان',
    });
  });

  it('names a mixed set as a set, never as one guessed kind', () => {
    expect(lastLinePreview(line({ mimeTypes: ['image/png', 'application/pdf'] }))).toEqual({
      kind: 'mixed',
      text: 'مرفقان',
    });
    expect(
      lastLinePreview(line({ mimeTypes: ['image/png', 'video/mp4', 'application/pdf'] }))
    ).toEqual({ kind: 'mixed', text: '3 مرفقات' });
  });

  it('lets the caption win over the kind, exactly as the bubble reads', () => {
    expect(lastLinePreview(line({ body: 'رحلة إلى الشام', mimeTypes: ['image/png'] }))).toEqual({
      kind: null,
      text: 'رحلة إلى الشام',
    });
  });

  it('keeps a recording’s automatic transcript out of the last line preview', () => {
    expect(lastLinePreview(line({ body: 'نص التفريغ الآلي', mimeTypes: ['audio/wav'] }))).toEqual({
      kind: 'voice',
      text: 'رسالة صوتيَّة',
    });
    expect(lastLinePreview(line({ body: 'نص التفريغ الآلي', mimeTypes: ['audio/mpeg'] }))).toEqual({
      kind: 'audio',
      text: 'ملف صوتي',
    });
  });

  it('draws a point instead of an empty preview', () => {
    expect(lastLinePreview(line({ hasLocation: true }))).toEqual({
      kind: 'location',
      text: 'موقع',
    });
  });

  it('draws the assistant’s drawing instead of an empty preview', () => {
    expect(lastLinePreview(line({ hasVisual: true }))).toEqual({
      kind: 'drawing',
      text: 'رسم',
    });
  });

  it('reads a point before files when a message carries both', () => {
    expect(lastLinePreview(line({ mimeTypes: ['image/png'], hasLocation: true }))).toEqual({
      kind: 'location',
      text: 'موقع',
    });
  });

  it('still says «ملف» for a row cached before the MIME list existed', () => {
    expect(lastLinePreview(line({ hasAttachments: true }))).toEqual({
      kind: 'file',
      text: 'ملف',
    });
  });

  it('says there are no messages yet', () => {
    expect(lastLinePreview(null)).toEqual({ kind: null, text: 'لا رسائل بعد' });
  });
});
