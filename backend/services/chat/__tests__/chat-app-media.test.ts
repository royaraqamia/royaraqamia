import { describe, expect, it, vi } from 'vitest';

import { storeGeneratedMedia } from '@/backend/services/chat/chat-app-media';

function deps() {
  return {
    apps: {
      fetchMedia: vi.fn(async () => ({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: 'image/png',
      })),
    },
    attachments: { upload: vi.fn(async () => true) },
    userId: 'user-1',
    connectionId: 'conn-1',
    conversationId: 'conversation-1',
  };
}

describe('member-paid media from a connected app (ADR-0216)', () => {
  it('stores a declared file beside its MIME even when the link has no extension', async () => {
    const setup = deps();
    const outcome = await storeGeneratedMedia({
      ...setup,
      result: {
        isError: false,
        content: [],
        structured: {
          url: 'https://cdn.example/files/8e2f?signature=abc',
          mimeType: 'image/png',
        },
      },
    });

    expect(setup.apps.fetchMedia).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://cdn.example/files/8e2f?signature=abc' })
    );
    expect(outcome.status).toBe('ok');
    expect(outcome.status === 'ok' && outcome.media).toMatchObject([
      {
        kind: 'image',
        mimeType: 'image/png',
        byteSize: 3,
      },
    ]);
    expect(setup.attachments.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^conversation-1\/generated\/.*\.png$/),
      expect.any(Uint8Array),
      'image/png'
    );
  });

  it('never follows a non-renderable or non-https answer', async () => {
    const setup = deps();
    const outcome = await storeGeneratedMedia({
      ...setup,
      result: {
        isError: false,
        content: [{ type: 'text', text: 'http://cdn.example/clip.mp4' }],
        structured: null,
      },
    });

    expect(outcome).toEqual({ status: 'none' });
    expect(setup.apps.fetchMedia).not.toHaveBeenCalled();
  });

  it('reports one failure when the vendor marks the call as an error', async () => {
    const setup = deps();
    await expect(
      storeGeneratedMedia({ ...setup, result: { isError: true, content: [], structured: null } })
    ).resolves.toEqual({ status: 'failed' });
    expect(setup.apps.fetchMedia).not.toHaveBeenCalled();
  });

  it('stores audio and generic files from any connected tool result', async () => {
    const setup = deps();
    setup.apps.fetchMedia = vi
      .fn()
      .mockResolvedValueOnce({ bytes: new Uint8Array([1, 2]), mimeType: 'audio/mpeg' })
      .mockResolvedValueOnce({
        bytes: new Uint8Array([3, 4, 5]),
        mimeType: 'application/pdf',
      });

    const outcome = await storeGeneratedMedia({
      ...setup,
      appName: 'Notebook',
      result: {
        isError: false,
        content: [
          { type: 'text', text: 'https://cdn.example/song.mp3' },
          {
            type: 'text',
            text: JSON.stringify({
              fileUrl: 'https://cdn.example/files/export',
              mimeType: 'application/pdf',
              fileName: 'تقرير.pdf',
            }),
          },
        ],
        structured: null,
      },
    });

    expect(outcome.status).toBe('ok');
    expect(outcome.status === 'ok' && outcome.media).toMatchObject([
      {
        kind: 'audio',
        mimeType: 'audio/mpeg',
        byteSize: 2,
        appName: 'Notebook',
      },
      {
        kind: 'file',
        mimeType: 'application/pdf',
        fileName: 'تقرير.pdf',
        byteSize: 3,
        appName: 'Notebook',
      },
    ]);
    expect(setup.attachments.upload).toHaveBeenCalledTimes(2);
    expect(setup.attachments.upload).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/^conversation-1\/generated\/.*\.mp3$/),
      expect.any(Uint8Array),
      'audio/mpeg'
    );
    expect(setup.attachments.upload).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/^conversation-1\/generated\/.*\.pdf$/),
      expect.any(Uint8Array),
      'application/pdf'
    );
  });

  it('keeps at most the remaining album slots (four per reply)', async () => {
    const setup = deps();
    const result = {
      isError: false,
      structured: null,
      content: Array.from({ length: 6 }, (_, index) => ({
        type: 'text',
        text: `https://cdn.example/out-${index}.png`,
      })),
    };

    const outcome = await storeGeneratedMedia({ ...setup, result, limit: 4 });

    expect(outcome.status).toBe('ok');
    expect(outcome.status === 'ok' && outcome.media).toHaveLength(4);
    expect(setup.apps.fetchMedia).toHaveBeenCalledTimes(4);
    expect(setup.attachments.upload).toHaveBeenCalledTimes(4);
  });

  it('skips a URL that another tool call already stored in the same turn', async () => {
    const setup = deps();
    const result = {
      isError: false,
      structured: null,
      content: [{ type: 'text', text: 'https://cdn.example/one.png' }],
    };

    const outcome = await storeGeneratedMedia({
      ...setup,
      result,
      excludeUrls: new Set(['https://cdn.example/one.png']),
    });

    expect(outcome).toEqual({ status: 'none' });
    expect(setup.apps.fetchMedia).not.toHaveBeenCalled();
  });
});
