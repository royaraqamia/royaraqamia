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

/** The `assistant:` key of the general assistant's draft, which names no specialist. */
const GENERAL_ASSISTANT_DRAFT_KEY = 'new';

export interface ChatDraftServiceDeps {
  /** The same membership rule every thread write runs. */
  assertMember: (userId: string, conversationId: string) => Promise<unknown>;
  /** The thread a draft names, read for its kind and specialist before it is saved. */
  findConversation: (
    conversationId: string
  ) => Promise<{ kind: string; specialistKey?: string | null } | null>;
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
  return {
    body: row.body,
    attachments: row.attachments,
    conversationId: row.conversation_id,
    updatedAt: row.updated_at,
  };
}

/**
 * One composer's unsent material, shared across the member's devices.
 *
 * The scope is the client's key: `chat:<uuid>` for a thread, `assistant:<key>`
 * for the first message to an assistant. A thread scope must pass the same
 * active-membership check as a message write; an assistant scope has no thread
 * until its first file is staged (#2420), and when it names one the service
 * accepts it only if it is an `agent` thread of the same key that the caller
 * belongs to. The general key (`assistant:new`) names a thread with no
 * specialist, a named key a thread of that specialist.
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
    const chatConversationId = this.checkScope(input.scope);
    const assistantConversationId =
      chatConversationId === null ? (input.conversationId ?? null) : null;

    if (chatConversationId) {
      await this.deps.assertMember(userId, chatConversationId);
    } else if (assistantConversationId) {
      await this.assertAssistantThread(userId, input.scope, assistantConversationId);
    }

    if ((input.attachments?.length ?? 0) > CHAT_ATTACHMENTS_PER_MESSAGE_MAX) {
      throw new ChatError(400, 'مسودة غير صالحة');
    }
    if (
      (input.attachments?.length ?? 0) > 0 &&
      chatConversationId === null &&
      !assistantConversationId
    ) {
      // Files need the thread their upload path names; an assistant draft mints
      // that thread when the first file is staged (#2420).
      throw new ChatError(400, 'مسودة غير صالحة');
    }

    const body = input.body === undefined ? null : normalizeChatBody(input.body);
    const attachments: ChatAttachmentInput[] | null = input.attachments ?? null;

    try {
      const row = await this.repo.save(
        userId,
        input.scope,
        chatConversationId ?? assistantConversationId,
        body,
        attachments
      );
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

  /**
   * An assistant draft's hidden thread: `agent`, the key's own specialist (or
   * none for `new`), and one the caller is still an active member of. The
   * database repeats the rule for a direct write, so a forged id is refused
   * even when the service is bypassed.
   */
  private async assertAssistantThread(
    userId: string,
    scope: string,
    conversationId: string
  ): Promise<void> {
    const key = scope.slice('assistant:'.length);
    const conversation = await this.deps.findConversation(conversationId);
    const expectedSpecialist = key === GENERAL_ASSISTANT_DRAFT_KEY ? null : key;
    if (
      !conversation ||
      conversation.kind !== 'agent' ||
      (conversation.specialistKey ?? null) !== expectedSpecialist
    ) {
      throw new ChatError(400, 'مسودة غير صالحة');
    }
    await this.deps.assertMember(userId, conversationId);
  }

  /** The scope's shape is one contract on both clients; the thread comes from it. */
  private checkScope(scope: string): string | null {
    if (!CHAT_DRAFT_SCOPE_PATTERN.test(scope)) {
      throw new ChatError(400, 'مسودة غير صالحة');
    }
    return chatDraftConversationId(scope);
  }
}
