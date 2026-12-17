import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatError, ChatService, type ChatServiceDeps } from '@/backend/services/chat/chat-service';
import type { ChatRepository } from '@/backend/repositories/chat/chat-repository';

const reader = vi.hoisted(() => ({
  readDocumentText: vi.fn(),
  withDocumentSlot: vi.fn(async (work: () => Promise<unknown>) => work()),
  DocumentReadBusyError: class DocumentReadBusyError extends Error {},
  DocumentReadError: class DocumentReadError extends Error {},
}));

vi.mock('@/backend/services/chat/document-text', () => reader);

const me = '5f0f3c62-6a37-4a0b-9f0e-2b4c8f7a1d33';
const record = (mimeType = 'application/pdf') => ({
  id: 'a-1',
  messageId: 'm-1',
  uploaderId: me,
  storagePath: 'c-1/u-1/report',
  fileName: 'report',
  mimeType,
  byteSize: 512,
});

function serviceFor(mimeType = 'application/pdf', bytes: Uint8Array | null = new Uint8Array([1])) {
  const download = vi.fn(async () => bytes);
  const repository = {
    findParticipants: vi.fn(async () => [
      {
        conversationId: 'c-1',
        userId: me,
        role: 'owner',
        status: 'active',
        lastReadAt: null,
        joinedAt: null,
      },
    ]),
    findAttachmentInConversation: vi.fn(async () => record(mimeType)),
  } as unknown as ChatRepository;
  const deps = { attachments: { download } } as unknown as ChatServiceDeps;
  return { service: new ChatService(repository, deps), download };
}

describe('ChatService.attachmentText', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives the viewer the same bounded words the assistant reads', async () => {
    const { service, download } = serviceFor();
    reader.readDocumentText.mockResolvedValue({ text: 'محتوى التقرير', cut: null });

    await expect(service.attachmentText(me, 'c-1', 'a-1')).resolves.toEqual({
      text: 'محتوى التقرير',
      cut: null,
    });
    expect(reader.withDocumentSlot).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledWith('c-1/u-1/report');
    expect(reader.readDocumentText).toHaveBeenCalledWith(expect.any(Uint8Array), 'application/pdf');
  });

  it('refuses a file that is not a document before downloading it', async () => {
    const { service, download } = serviceFor('image/png');
    await expect(service.attachmentText(me, 'c-1', 'a-1')).rejects.toMatchObject({ status: 415 });
    expect(download).not.toHaveBeenCalled();
  });

  it('refuses a member of another thread', async () => {
    const other = {
      findParticipants: vi.fn(async () => []),
      findAttachmentInConversation: vi.fn(async () => record()),
    } as unknown as ChatRepository;
    const remote = new ChatService(other, { attachments: {} } as unknown as ChatServiceDeps);
    await expect(remote.attachmentText(me, 'c-1', 'a-1')).rejects.toBeInstanceOf(ChatError);
  });

  it('answers an empty reading with empty text, not a refusal', async () => {
    const { service } = serviceFor('application/pdf', null);
    reader.readDocumentText.mockResolvedValue(null);
    await expect(service.attachmentText(me, 'c-1', 'a-1')).resolves.toEqual({
      text: '',
      cut: null,
    });
  });

  it('extracts a generated document by its conversation-scoped storage path', async () => {
    const { service, download } = serviceFor();
    reader.readDocumentText.mockResolvedValue({ text: 'تقرير منشأ', cut: null });

    await expect(
      service.mediaText(me, 'c-1', 'c-1/generated/doc.pdf', 'application/pdf')
    ).resolves.toEqual({ text: 'تقرير منشأ', cut: null });
    expect(download).toHaveBeenCalledWith('c-1/generated/doc.pdf');
  });

  it('refuses a generated path from another conversation', async () => {
    const { service, download } = serviceFor();
    await expect(
      service.mediaText(me, 'c-1', 'c-2/generated/doc.pdf', 'application/pdf')
    ).rejects.toMatchObject({ status: 404 });
    expect(download).not.toHaveBeenCalled();
  });
});
