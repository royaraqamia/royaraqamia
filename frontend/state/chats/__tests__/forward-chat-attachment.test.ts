import { beforeEach, describe, expect, it, vi } from 'vitest';

import { forwardChatAttachment } from '@/frontend/state/chats/forward-chat-attachment';
import { CHAT_ATTACHMENT_MAX_BYTES } from '@/shared/contracts/chat';

const api = vi.hoisted(() => ({
  sendChatMessage: vi.fn(),
  startDirectChat: vi.fn(),
}));
const transport = vi.hoisted(() => ({ uploadChatAttachmentBlob: vi.fn() }));

vi.mock('@/frontend/api/chats', () => api);
vi.mock('@/frontend/transport/supabase/chat-attachments', () => transport);

const item = {
  id: 'a-1',
  fileName: 'report.pdf',
  mimeType: 'application/pdf',
  byteSize: 1024,
  resolveUrl: vi.fn(async () => 'blob:source'),
};

describe('forwardChatAttachment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('copies the bytes into the destination thread, not a link to the source', async () => {
    api.startDirectChat.mockResolvedValue({ success: true, conversationId: 'c-2' });
    api.sendChatMessage.mockResolvedValue({ success: true });
    transport.uploadChatAttachmentBlob.mockResolvedValue({
      storagePath: 'c-2/new/file.pdf',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      byteSize: 3,
    });
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))) as typeof fetch;

    await expect(forwardChatAttachment(item, 'peer-2')).resolves.toEqual({
      ok: true,
      conversationId: 'c-2',
    });
    expect(api.startDirectChat).toHaveBeenCalledWith('peer-2', 'picker');
    expect(transport.uploadChatAttachmentBlob).toHaveBeenCalledWith('c-2', expect.any(Blob), {
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
    });
    expect(api.sendChatMessage).toHaveBeenCalledWith('c-2', {
      body: '',
      attachments: [expect.objectContaining({ storagePath: 'c-2/new/file.pdf' })],
    });
  });

  it('refuses a file above the upload ceiling before it spends storage', async () => {
    api.startDirectChat.mockResolvedValue({ success: true, conversationId: 'c-2' });
    globalThis.fetch = vi.fn(
      async () =>
        ({
          ok: true,
          blob: async () => ({ size: CHAT_ATTACHMENT_MAX_BYTES + 1 }),
        }) as unknown as Response
    ) as typeof fetch;

    await expect(forwardChatAttachment(item, 'peer-2')).resolves.toEqual({ ok: false });
    expect(transport.uploadChatAttachmentBlob).not.toHaveBeenCalled();
    expect(api.sendChatMessage).not.toHaveBeenCalled();
  });

  it('does not send when the destination chat could not be opened', async () => {
    api.startDirectChat.mockResolvedValue({ success: false });
    await expect(forwardChatAttachment(item, 'peer-2')).resolves.toEqual({ ok: false });
    expect(api.sendChatMessage).not.toHaveBeenCalled();
  });
});
