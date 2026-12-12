import {
  CHAT_DRAFT_SCOPE_PATTERN,
  chatDraftConversationId,
  normalizeChatBody,
  type ChatDraft,
  type ChatDraftInput,
} from '@/shared/contracts/chat';
import type { ChatDraftRepository } from '@/backend/repositories/chat/chat-draft-repository';

import { ChatError } from './chat-service';

export interface ChatDraftServiceDeps {
  /** The same membership rule every thread write runs. */
  assertMember: (userId: string, conversationId: string) => Promise<unknown>;
}

/**
 * One composer's unsent words, shared across the member's devices.
 *
 * The scope is the client's key: `chat:<uuid>` for a thread, `assistant:<key>`
 * for the first message to an assistant. A thread scope must pass the same
 * active-membership check as a message write; an assistant scope has no thread
 * yet, and RLS already limits the row to its owner. A body that normalises to
 * nothing deletes the row, because an empty draft is not a draft.
 */
export class ChatDraftService {
  constructor(
    private readonly repo: ChatDraftRepository,
    private readonly deps: ChatDraftServiceDeps
  ) {}

  async read(userId: string, scope: string): Promise<ChatDraft | null> {
    const conversationId = this.checkScope(scope);
    if (conversationId) await this.deps.assertMember(userId, conversationId);

    const row = await this.repo.get(userId, scope);
    return row ? { body: row.body, updatedAt: row.updated_at } : null;
  }

  async save(userId: string, input: ChatDraftInput): Promise<ChatDraft | null> {
    const conversationId = this.checkScope(input.scope);
    if (conversationId) await this.deps.assertMember(userId, conversationId);

    const body = normalizeChatBody(input.body);
    if (!body) {
      await this.repo.delete(userId, input.scope);
      return null;
    }

    const row = await this.repo.save(userId, input.scope, conversationId, body);
    return { body: row.body, updatedAt: row.updated_at };
  }

  async clear(userId: string, scope: string): Promise<void> {
    this.checkScope(scope);
    await this.repo.delete(userId, scope);
  }

  /** The scope's shape is one contract on both clients; the thread comes from it. */
  private checkScope(scope: string): string | null {
    if (!CHAT_DRAFT_SCOPE_PATTERN.test(scope)) {
      throw new ChatError(400, 'مسودة غير صالحة');
    }
    return chatDraftConversationId(scope);
  }
}
