import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatError, ChatService, type ChatServiceDeps } from '@/backend/services/chat/chat-service';
import type { ChatRepository } from '@/backend/repositories/chat/chat-repository';

const previewer = vi.hoisted(() => ({
  renderPdfPagePreview: vi.fn(),
  PDF_PREVIEW_CACHE_PAGES_MAX: 50,
  PdfPreviewError: class PdfPreviewError extends Error {
    constructor(readonly reason: string) {
      super(reason);
      this.name = 'PdfPreviewError';
    }
  },
}));

const documents = vi.hoisted(() => ({
  withDocumentSlot: vi.fn(async (work: () => Promise<unknown>) => work()),
  DocumentReadBusyError: class DocumentReadBusyError extends Error {},
  DocumentReadError: class DocumentReadError extends Error {},
  readDocumentText: vi.fn(),
}));

vi.mock('@/backend/services/chat/pdf-preview', () => previewer);
vi.mock('@/backend/services/chat/document-text', () => documents);

const me = '5f0f3c62-6a37-4a0b-9f0e-2b4c8f7a1d33';
const preview = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  contentType: 'image/png' as const,
  page: 1,
  pages: 2,
};
const record = (mimeType = 'application/pdf') => ({
  id: 'a-1',
  messageId: 'm-1',
  uploaderId: me,
  storagePath: 'c-1/u-1/report.pdf',
  fileName: 'report.pdf',
  mimeType,
  byteSize: 512,
});

function serviceFor(
  mimeType = 'application/pdf',
  bytes: Uint8Array | null = new Uint8Array([1]),
  views?: {
    readPage: ReturnType<typeof vi.fn>;
    readPageCount: ReturnType<typeof vi.fn>;
    writePage: ReturnType<typeof vi.fn>;
    writePageCount: ReturnType<typeof vi.fn>;
  }
) {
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
  const deps = {
    attachments: { download },
    ...(views ? { pdfViews: views } : {}),
  } as unknown as ChatServiceDeps;
  return { service: new ChatService(repository, deps), download };
}

describe('ChatService PDF previews', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders an attachment page under the shared document slot', async () => {
    const { service, download } = serviceFor();
    previewer.renderPdfPagePreview.mockResolvedValue(preview);

    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).resolves.toEqual(preview);
    expect(documents.withDocumentSlot).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledWith('c-1/u-1/report.pdf');
    expect(previewer.renderPdfPagePreview).toHaveBeenCalledWith(expect.any(Uint8Array), 1, 0);
  });

  it('refuses a non-PDF attachment before downloading it', async () => {
    const { service, download } = serviceFor('image/png');

    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toMatchObject({
      status: 415,
    });
    expect(download).not.toHaveBeenCalled();
  });

  it('refuses a member of another thread', async () => {
    const repository = {
      findParticipants: vi.fn(async () => []),
      findAttachmentInConversation: vi.fn(async () => record()),
    } as unknown as ChatRepository;
    const service = new ChatService(repository, {
      attachments: {},
    } as unknown as ChatServiceDeps);

    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toBeInstanceOf(ChatError);
  });

  it('pins generated media paths to their conversation and MIME', async () => {
    const { service, download } = serviceFor();
    previewer.renderPdfPagePreview.mockResolvedValue(preview);

    await expect(
      service.mediaPreview(me, 'c-1', 'c-1/generated/doc.pdf', 'application/pdf', 1)
    ).resolves.toEqual(preview);
    expect(download).toHaveBeenCalledWith('c-1/generated/doc.pdf');

    await expect(
      service.mediaPreview(me, 'c-1', 'c-2/generated/doc.pdf', 'application/pdf', 1)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.mediaPreview(me, 'c-1', 'c-1/generated/doc.pdf', 'image/png', 1)
    ).rejects.toMatchObject({ status: 415 });
  });

  it('maps renderer refusals to the same refusal envelope as document reads', async () => {
    const { service } = serviceFor();
    previewer.renderPdfPagePreview.mockRejectedValueOnce(new previewer.PdfPreviewError('broken'));
    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toMatchObject({
      status: 422,
    });

    previewer.renderPdfPagePreview.mockRejectedValueOnce(
      new previewer.PdfPreviewError('too-large')
    );
    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toMatchObject({
      status: 413,
    });

    previewer.renderPdfPagePreview.mockRejectedValueOnce(new previewer.PdfPreviewError('page'));
    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toMatchObject({
      status: 400,
    });

    documents.withDocumentSlot.mockRejectedValueOnce(new documents.DocumentReadBusyError());
    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1)).rejects.toMatchObject({
      status: 503,
    });
  });

  it('serves a cached page without downloading or rendering the source', async () => {
    const views = {
      readPage: vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
      readPageCount: vi.fn(async () => 4),
      writePage: vi.fn(async () => true),
      writePageCount: vi.fn(async () => true),
    };
    const { service, download } = serviceFor('application/pdf', new Uint8Array([1]), views);

    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 2, 90)).resolves.toEqual({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      contentType: 'image/png',
      page: 2,
      pages: 4,
    });
    expect(views.readPage).toHaveBeenCalledWith('c-1/u-1/report.pdf', 2, 90);
    expect(download).not.toHaveBeenCalled();
    expect(previewer.renderPdfPagePreview).not.toHaveBeenCalled();
  });

  it('writes a rendered page and its page count into the view cache', async () => {
    const views = {
      readPage: vi.fn(async () => null),
      readPageCount: vi.fn(async () => null),
      writePage: vi.fn(async () => true),
      writePageCount: vi.fn(async () => true),
    };
    const { service } = serviceFor('application/pdf', new Uint8Array([1]), views);
    previewer.renderPdfPagePreview.mockResolvedValue({ ...preview, pages: 2 });

    await expect(service.attachmentPreview(me, 'c-1', 'a-1', 1, 180)).resolves.toEqual({
      ...preview,
      pages: 2,
    });
    expect(views.writePage).toHaveBeenCalledWith('c-1/u-1/report.pdf', 1, 180, preview.bytes);
    expect(views.writePageCount).toHaveBeenCalledWith('c-1/u-1/report.pdf', 2);
  });
});
