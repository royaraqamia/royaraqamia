import { isRepositoryError } from '@/backend/shared/repository-error';
import {
  CHAT_ATTACHMENTS_PER_MESSAGE_MAX,
  CHAT_DRAFT_SCOPE_PATTERN,
  chatDraftConversationId,
  normalizeChatBody,
  type ChatAttachmentInput,
  type ChatDraft,
  type ChatDraftInput,
} from '@/shared/contracts/chat';
import type {
  ChatDraftRepository,
  ChatDraftRow,
} from '@/backend/repositories/chat/chat-draft-repository';

import { ChatError } from './chat-service';

export interface ChatDraftServiceDeps {
  /** The same membership rule every thread write runs. */
  assertMember: (userId: string, conversationId: string) => Promise<unknown>;
}

/** The one sentence a full draft answers, whatever the trigger named. */
const DRAFT_QUOTA_SENTENCE = 'مساحة المرفقات ممتلئة';

/**
 * Whether the database refused the draft's files on quota. `53400` is the code
 * both attachment triggers raise; the `chat draft …` prefix is what separates
 * this refusal from a message's own (#2419).
 */
function isDraftQuotaRefusal(error: unknown): boolean {
  if (!isRepositoryError(error)) return false;
  const cause = error.cause as { code?: unknown; message?: unknown } | null;
  return (
    cause?.code === '53400' &&
    typeof cause.message === 'string' &&
    cause.message.startsWith('chat draft')
  );
}

function toDraft(row: ChatDraftRow): ChatDraft {
  return { body: row.body, attachments: row.attachments, updatedAt: row.updated_at };
}

/**
 * One composer's unsent material, shared across the member's devices.
 *
 * The scope is the client's key: `chat:<uuid>` for a thread, `assistant:<key>`
 * for the first message to an assistant. A thread scope must pass the same
 * active-membership check as a message write; an assistant scope has no thread
 * yet, and RLS already limits the row to its owner. An assistant draft holds no
 * files: its upload path names the conversation, which does not exist until the
 * send mints it.
 *
 * The save is partial. A body-only save keeps the stored files and a files-only
 * save keeps the words; `body: ''` clears the words without touching the files.
 * A row left empty on both sides is not a draft and is removed.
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
    return row ? toDraft(row) : null;
  }

  async save(userId: string, input: ChatDraftInput): Promise<ChatDraft | null> {
    const conversationId = this.checkScope(input.scope);
    if (conversationId) await this.deps.assertMember(userId, conversationId);

    if ((input.attachments?.length ?? 0) > CHAT_ATTACHMENTS_PER_MESSAGE_MAX) {
      throw new ChatError(400, 'مسودة غير صالحة');
    }
    if (conversationId === null && (input.attachments?.length ?? 0) > 0) {
      // An assistant thread is minted by the send, so there is no thread for an
      // object's path to belong to before it.
      throw new ChatError(400, 'مسودة غير صالحة');
    }

    const body = input.body === undefined ? null : normalizeChatBody(input.body);
    const attachments: ChatAttachmentInput[] | null = input.attachments ?? null;

    try {
      const row = await this.repo.save(userId, input.scope, conversationId, body, attachments);
      return row ? toDraft(row) : null;
    } catch (error) {
      if (isDraftQuotaRefusal(error)) throw new ChatError(409, DRAFT_QUOTA_SENTENCE);
      throw error;
    }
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
