import { describe, expect, it, vi } from 'vitest';

import type {
  ChatDraftRepository,
  ChatDraftRow,
} from '@/backend/repositories/chat/chat-draft-repository';
import { ChatDraftService } from '@/backend/services/chat/chat-draft-service';

const updatedAt = '2026-12-12T10:00:00.000Z';

function makeRepo() {
  const rows = new Map<string, ChatDraftRow>();
  const get = vi.fn(async (_userId: string, scope: string) => rows.get(scope) ?? null);
  const save = vi.fn(
    async (
      _userId: string,
      scope: string,
      _conversationId: string | null,
      body: string
    ): Promise<ChatDraftRow> => {
      const row = { body, updated_at: updatedAt };
      rows.set(scope, row);
      return row;
    }
  );
  const remove = vi.fn(async (_userId: string, scope: string) => {
    rows.delete(scope);
  });
  return {
    repo: { get, save, delete: remove } as ChatDraftRepository,
    get,
    save,
    remove,
  };
}

describe('ChatDraftService', () => {
  it('saves the words and answers the server timestamp', async () => {
    const { repo, save } = makeRepo();
    const assertMember = vi.fn(async () => ({}));
    const service = new ChatDraftService(repo, { assertMember });

    const draft = await service.save('u-1', {
      scope: 'chat:00000000-0000-0000-0000-000000000001',
      body: '  سطر لم يُرسل  ',
    });

    expect(assertMember).toHaveBeenCalledWith('u-1', '00000000-0000-0000-0000-000000000001');
    expect(save).toHaveBeenCalledWith(
      'u-1',
      'chat:00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000001',
      'سطر لم يُرسل'
    );
    expect(draft).toEqual({ body: 'سطر لم يُرسل', updatedAt });
  });

  it('deletes the row rather than storing an empty draft', async () => {
    const { repo, remove } = makeRepo();
    const service = new ChatDraftService(repo, { assertMember: vi.fn(async () => ({})) });

    const draft = await service.save('u-1', { scope: 'assistant:new', body: '   ' });

    expect(draft).toBeNull();
    expect(remove).toHaveBeenCalledWith('u-1', 'assistant:new');
  });

  it('reads a thread draft only for an active member', async () => {
    const { repo, get } = makeRepo();
    const assertMember = vi.fn(async () => ({}));
    const service = new ChatDraftService(repo, { assertMember });
    const scope = 'chat:00000000-0000-0000-0000-000000000001';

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
    expect(save).toHaveBeenCalledWith('u-1', 'assistant:dentist', null, 'سؤال');
  });

  it('refuses a key that is neither a thread nor an assistant scope', async () => {
    const service = new ChatDraftService(makeRepo().repo, {
      assertMember: vi.fn(async () => ({})),
    });

    await expect(service.read('u-1', 'comment:c-1')).rejects.toMatchObject({ status: 400 });
  });
});
