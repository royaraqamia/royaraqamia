import { describe, expect, it, vi } from 'vitest';

import type {
  ChatDraftRepository,
  ChatDraftRow,
} from '@/backend/repositories/chat/chat-draft-repository';
import { RepositoryError } from '@/backend/shared/repository-error';
import { ChatDraftService } from '@/backend/services/chat/chat-draft-service';
import type { ChatAttachmentInput } from '@/shared/contracts/chat';

const updatedAt = '2026-12-12T10:00:00.000Z';
const scope = 'chat:00000000-0000-0000-0000-000000000001';

const file: ChatAttachmentInput = {
  storagePath: '00000000-0000-0000-0000-000000000001/abc/file.pdf',
  fileName: 'فاتورة.pdf',
  mimeType: 'application/pdf',
  byteSize: 1024,
};

function makeRepo() {
  const rows = new Map<string, ChatDraftRow>();
  const get = vi.fn(async (_userId: string, key: string) => rows.get(key) ?? null);
  /**
   * The real merge lives in `save_chat_draft`: null keeps the stored half, an
   * empty value clears it, and a row empty on both sides goes.
   */
  const save = vi.fn(
    async (
      _userId: string,
      key: string,
      _conversationId: string | null,
      body: string | null,
      attachments: ChatAttachmentInput[] | null
    ): Promise<ChatDraftRow | null> => {
      const current = rows.get(key);
      const nextBody = body === null ? (current?.body ?? '') : body;
      const nextAttachments = attachments === null ? (current?.attachments ?? []) : attachments;

      if (nextBody.trim().length === 0 && nextAttachments.length === 0) {
        rows.delete(key);
        return null;
      }

      const row = { body: nextBody, attachments: nextAttachments, updated_at: updatedAt };
      rows.set(key, row);
      return row;
    }
  );
  const remove = vi.fn(async (_userId: string, key: string) => {
    rows.delete(key);
  });
  return {
    repo: { get, save, delete: remove } as ChatDraftRepository,
    get,
    save,
    remove,
    rows,
  };
}

function makeService(repo: ChatDraftRepository) {
  return new ChatDraftService(repo, { assertMember: vi.fn(async () => ({})) });
}

describe('ChatDraftService', () => {
  it('saves the words and answers the server timestamp', async () => {
    const { repo, save } = makeRepo();
    const service = makeService(repo);

    const draft = await service.save('u-1', { scope, body: '  سطر لم يُرسل  ' });

    expect(save).toHaveBeenCalledWith(
      'u-1',
      scope,
      '00000000-0000-0000-0000-000000000001',
      'سطر لم يُرسل',
      null
    );
    expect(draft).toEqual({ body: 'سطر لم يُرسل', attachments: [], updatedAt });
  });

  it('keeps the staged files when only the words are saved', async () => {
    const { repo, rows } = makeRepo();
    const service = makeService(repo);
    rows.set(scope, { body: 'قديم', attachments: [file], updated_at: updatedAt });

    const draft = await service.save('u-1', { scope, body: 'جديد' });

    expect(draft).toMatchObject({ body: 'جديد', attachments: [file] });
  });

  it('keeps the words when only the files are saved', async () => {
    const { repo, rows } = makeRepo();
    const service = makeService(repo);
    rows.set(scope, { body: 'سؤال', attachments: [], updated_at: updatedAt });

    const draft = await service.save('u-1', { scope, attachments: [file] });

    expect(draft).toMatchObject({ body: 'سؤال', attachments: [file] });
  });

  it('keeps a files-only draft when the words are cleared', async () => {
    const { repo, rows } = makeRepo();
    const service = makeService(repo);
    rows.set(scope, { body: 'سؤال', attachments: [file], updated_at: updatedAt });

    const draft = await service.save('u-1', { scope, body: '' });

    expect(draft).toMatchObject({ body: '', attachments: [file] });
  });

  it('deletes the row rather than storing an empty draft', async () => {
    const { repo, remove } = makeRepo();
    const service = makeService(repo);

    const draft = await service.save('u-1', { scope: 'assistant:new', body: '   ' });

    expect(draft).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  it('refuses a file on an assistant draft, which has no thread to own it', async () => {
    const service = makeService(makeRepo().repo);

    await expect(
      service.save('u-1', { scope: 'assistant:dentist', attachments: [file] })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('answers the one Arabic sentence when the draft quota refuses the files', async () => {
    const save = vi.fn(async () => {
      throw new RepositoryError('chat.drafts.save', {
        code: '53400',
        message: 'chat draft member storage is full',
      });
    });
    const service = makeService({ ...makeRepo().repo, save });

    await expect(service.save('u-1', { scope, attachments: [file] })).rejects.toMatchObject({
      status: 409,
      message: 'مساحة المرفقات ممتلئة',
    });
  });

  it('leaves a message quota refusal as it was', async () => {
    const save = vi.fn(async () => {
      throw new RepositoryError('chat.drafts.save', {
        code: '53400',
        message: 'chat attachment member storage is full',
      });
    });
    const service = makeService({ ...makeRepo().repo, save });

    await expect(service.save('u-1', { scope, attachments: [file] })).rejects.toBeInstanceOf(
      RepositoryError
    );
  });

  it('reads a thread draft only for an active member', async () => {
    const { repo, get } = makeRepo();
    const assertMember = vi.fn(async () => ({}));
    const service = new ChatDraftService(repo, { assertMember });

    await expect(service.read('u-1', scope)).resolves.toBeNull();
    expect(get).toHaveBeenCalledWith('u-1', scope);
    expect(assertMember).toHaveBeenCalledWith('u-1', '00000000-0000-0000-0000-000000000001');
  });

  it('keeps an assistant draft scoped to the member alone', async () => {
    const { repo, save } = makeRepo();
    const assertMember = vi.fn(async () => ({}));
    const service = new ChatDraftService(repo, { assertMember });

    await service.save('u-1', { scope: 'assistant:dentist', body: 'سؤال' });

    expect(assertMember).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith('u-1', 'assistant:dentist', null, 'سؤال', null);
  });

  it('refuses a key that is neither a thread nor an assistant scope', async () => {
    const service = makeService(makeRepo().repo);

    await expect(service.read('u-1', 'comment:c-1')).rejects.toMatchObject({ status: 400 });
  });
});
