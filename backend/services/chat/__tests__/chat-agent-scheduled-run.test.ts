import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AiChatClient, AiChatStreamEvent, AiChatWireMessage } from '@/backend/clients/ai-chat';
import type { ChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';
import type { ChatMessageRecord } from '@/backend/repositories/chat/chat-repository';
import type { SkillTelemetryRepository } from '@/backend/repositories/chat/skill-telemetry-repository';
import {
  ChatAgentService,
  type ChatAgentServiceDeps,
} from '@/backend/services/chat/chat-agent-service';
import type { ChatAgentTool } from '@/backend/services/chat/chat-agent-tools';
import type { ChatService } from '@/backend/services/chat/chat-service';
import type { ChatAgentAllowance, ChatAgentEvent, ChatMessage } from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import {
  AGENT_TASK_BUDGET_SPENT,
  AGENT_TASK_DID_NOTHING,
  AGENT_TASK_DIGEST_NO_UNDO,
  AGENT_TASK_DIGEST_REFUSED,
  AGENT_TASK_TIER_REFUSED,
  createAgentTaskMeter,
} from '@/backend/shared/domain/agent-task';

/**
 * A scheduled run is a turn without a witness (ADR-0184, #1444).
 *
 * These pin the three properties the acceptance names: a tier-2 write is refused
 * by the executor rather than proposed, a spent budget ends the run with a line
 * instead of an error, and a granted tier-1 tool still runs inside the ceiling.
 * The prompt lines are asserted beside the boundary, never instead of it.
 */

const CONVERSATION_ID = 'conversation-1';
const USER_ID = 'user-1';

const TURN_CONTEXT = { supabase: {} as never, ip: 'scheduler' };

const PRO_ALLOWANCE: ChatAgentAllowance = {
  plan: 'pro',
  member: { used: 3, cap: 40 },
  project: { used: 10, limit: 200 },
  resetsAt: '2026-11-03T00:00:00.000Z',
  apps: { used: 0, cap: 0, connected: 0 },
};

const AGENT_THREAD = {
  id: CONVERSATION_ID,
  kind: 'agent',
  status: 'active',
  title: 'نور',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  lastMessageAt: null,
  createdAt: '2026-11-02T08:00:00.000Z',
  participants: [],
  me: null,
  blockedByMe: false,
  canWrite: true,
  attachmentQuota: {
    fileBytes: 1,
    today: { usedBytes: 0, limitBytes: 1 },
    total: { usedBytes: 0, limitBytes: 1 },
    project: { usedBytes: 0, limitBytes: 1 },
  },
} as unknown as Awaited<ReturnType<ChatService['getThread']>>;

function message(id: string, body: string): ChatMessageRecord {
  return {
    id,
    conversationId: CONVERSATION_ID,
    senderId: null,
    senderKind: 'agent',
    body,
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-02T08:01:00.000Z',
    clientId: null,
  };
}

function scriptedClient(rounds: AiChatStreamEvent[][]): AiChatClient & {
  calls: AiChatWireMessage[][];
} {
  const calls: AiChatWireMessage[][] = [];

  return {
    model: 'deepseek-v4.1-flash',
    calls,
    async *streamReply() {},
    reply: async () => '',
    transcribe: async () => null,
    async *streamWithTools(messages) {
      calls.push(messages);
      for (const event of rounds[calls.length - 1] ?? []) yield event;
    },
  };
}

function textStream(...parts: string[]): AiChatStreamEvent[] {
  return parts.map((text) => ({ type: 'text' as const, text }));
}

function toolCall(name: string, args: Record<string, unknown>, id = 'call-1'): AiChatStreamEvent {
  return { type: 'tool', call: { id, name, arguments: JSON.stringify(args) } };
}

const PROPOSAL: ChatAgentAction = {
  id: 'action-1',
  conversationId: CONVERSATION_ID,
  messageId: 'message-p',
  tool: 'publish_post_draft',
  args: { post_id: 'post-1' },
  status: 'proposed',
  result: null,
  createdAt: '2026-11-02T08:01:00.000Z',
  resolvedAt: null,
  resolvedBy: null,
};

function makeService(overrides: Partial<ChatAgentServiceDeps> = {}) {
  const agent = {
    allowance: vi.fn(async () => PRO_ALLOWANCE),
    insertAgentMessage: vi.fn(async (_conversationId: string, body: string) =>
      message('message-2', body)
    ),
    startTurn: vi.fn(async () => 'turn-1'),
    setMessageMedia: vi.fn(async () => undefined),
    setTurnQuestion: vi.fn(async () => undefined),
    recordAttempt: vi.fn(async () => undefined),
    settleTurn: vi.fn(async () => undefined),
    failTurn: vi.fn(async () => undefined),
    dueTurns: vi.fn(async () => []),
    claimTurn: vi.fn(async () => null),
    findTurnByClientId: vi.fn(async () => null),
    openTurnForThread: vi.fn(async () => null),
    claimQueuedTurn: vi.fn(async () => null),
    findTurn: vi.fn(async () => null),
    setConversationPhase: vi.fn(async () => undefined),
    cancelTurn: vi.fn(async () => false),
  } satisfies ChatAgentRepository;

  const chats = {
    getThread: vi.fn(async () => AGENT_THREAD),
    sendMessage: vi.fn(async () => message('message-1', 'سؤال')),
    listMessages: vi.fn(async () => ({ messages: [], nextCursor: null, actions: [] })),
  } as unknown as ChatService;

  const telemetry = {
    record: vi.fn(async () => undefined),
    outcomes: vi.fn(async () => []),
  } satisfies SkillTelemetryRepository;

  const actions = {
    propose: vi.fn(async () => ({
      message: message('message-p', 'اقتراح') as unknown as ChatMessage,
      action: PROPOSAL,
    })),
    recordRun: vi.fn(async () => undefined),
  };

  const grants = {
    liveFor: vi.fn(async () => null),
    touch: vi.fn(async () => undefined),
  };

  const service = new ChatAgentService({
    agent,
    telemetry,
    chats,
    attachments: {
      download: vi.fn(async () => new Uint8Array([1, 2, 3])),
      upload: vi.fn(async () => true),
    },
    reserve: vi.fn(async () => ({ eventId: 'event-1', release: vi.fn(async () => undefined) })),
    reserveAppCall: vi.fn(async () => ({
      eventId: 'event-app-1',
      release: vi.fn(async () => undefined),
    })),
    usageState: vi.fn(async () => ({
      plan: 'pro' as const,
      unlimited: false,
      expiresAt: null,
      counters: [],
    })),
    client: scriptedClient([textStream('تم.')]),
    actions,
    grants,
    ...overrides,
  });

  return { service, agent, chats, actions, grants };
}

function writeTool(tier: ChatAgentTool['tier']): ChatAgentTool {
  return {
    name: 'publish_post_draft',
    kind: 'write',
    product: 'community',
    tier,
    description: 'ينشر مسودة',
    schema: z.strictObject({ post_id: z.string() }),
    run: vi.fn(async () => ({ published: true })),
  };
}

async function collect(events: AsyncGenerator<ChatAgentEvent>) {
  const received: ChatAgentEvent[] = [];
  for await (const event of events) received.push(event);
  return received;
}

function generousMeter() {
  return createAgentTaskMeter({ tokens: 1_000_000, toolCalls: 10, remoteCalls: 5 });
}

describe('a scheduled run (ADR-0184 decision 4)', () => {
  it('refuses a tier-2 write in the executor instead of proposing it', async () => {
    const publish = writeTool(2);
    const client = scriptedClient([
      [toolCall('publish_post_draft', { post_id: 'post-1' })],
      textStream('لم أنشر شيئاً.'),
    ]);
    const { service, agent, actions, grants } = makeService({
      client,
      resolveTool: () => publish,
    });

    const events = await collect(
      service.scheduledRun(
        USER_ID,
        CONVERSATION_ID,
        {
          prompt: 'انشر المسودة.',
          kind: 'task',
          ceiling: 1,
          meter: generousMeter(),
          timeoutMs: 5_000,
        },
        TURN_CONTEXT
      )
    );

    // The executor is the boundary: nothing ran and nothing was offered as a card.
    expect(publish.run).not.toHaveBeenCalled();
    expect(actions.propose).not.toHaveBeenCalled();
    // A tier-2 tool is decided before trust is read, so a grant cannot resurrect it.
    expect(grants.liveFor).not.toHaveBeenCalled();

    const wire = client.calls[1] ?? [];
    const refusal = wire.find((entry) => entry.role === 'tool');
    expect(String(refusal?.content)).toContain(AGENT_TASK_TIER_REFUSED);
    expect(events.at(-1)).toMatchObject({ type: 'done' });

    // The refusal is written into the one digest message, even though the
    // model's own sentence did not name the reason (#1446).
    const body = agent.insertAgentMessage.mock.calls.at(-1)?.[1] ?? '';
    expect(body).toContain(AGENT_TASK_DIGEST_REFUSED);
    expect(body).toContain(AGENT_TASK_TIER_REFUSED);
  });

  it('runs a granted tier-1 tool inside the ceiling', async () => {
    const record: ChatAgentTool = {
      name: 'record_expense',
      kind: 'write',
      product: 'spendtrack',
      tier: 1,
      description: 'يسجل مصروفاً',
      schema: z.strictObject({ amount: z.number() }),
      run: vi.fn(async () => ({ expense_id: 'expense-1' })),
    };
    const client = scriptedClient([
      [toolCall('record_expense', { amount: 5 })],
      textStream('سجلت المصروف.'),
    ]);
    const { service, agent, actions, grants } = makeService({
      client,
      resolveTool: () => record,
    });
    grants.liveFor.mockResolvedValue({ id: 'grant-1' } as never);

    await collect(
      service.scheduledRun(
        USER_ID,
        CONVERSATION_ID,
        {
          prompt: 'سجّل مصروف 5.',
          kind: 'task',
          ceiling: 1,
          meter: generousMeter(),
          timeoutMs: 5_000,
        },
        TURN_CONTEXT
      )
    );

    expect(record.run).toHaveBeenCalledTimes(1);
    expect(actions.recordRun).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'record_expense', tier: 1, status: 'applied', undo: true })
    );
    expect(actions.propose).not.toHaveBeenCalled();

    // The audit row has no description to name the expense, so no undo card is
    // offered and the digest says plainly that it cannot be rolled back.
    const body = agent.insertAgentMessage.mock.calls.at(-1)?.[1] ?? '';
    expect(body).toContain('سجلت المصروف.');
    expect(body).toContain(AGENT_TASK_DIGEST_NO_UNDO);
  });

  it('says so when a run did nothing', async () => {
    const client = scriptedClient([textStream()]);
    const { service, agent } = makeService({ client });

    const events = await collect(
      service.scheduledRun(
        USER_ID,
        CONVERSATION_ID,
        {
          prompt: 'لا تفعل شيئاً.',
          kind: 'task',
          ceiling: 1,
          meter: generousMeter(),
          timeoutMs: 5_000,
        },
        TURN_CONTEXT
      )
    );

    expect(events.at(-1)).toMatchObject({ type: 'done' });
    // One ordinary message, not a new surface or an empty line.
    expect(agent.insertAgentMessage).toHaveBeenCalledTimes(1);
    expect(agent.insertAgentMessage.mock.calls[0]?.[1]).toBe(AGENT_TASK_DID_NOTHING);
  });
});

describe('a scheduled run (ADR-0184 decision 6)', () => {
  it('ends a spent budget with a line, not an error', async () => {
    const client = scriptedClient([textStream('لن يُقرأ هذا.')]);
    const { service, agent } = makeService({ client });
    const meter = createAgentTaskMeter({ tokens: 0, toolCalls: 5, remoteCalls: 5 });

    const events = await collect(
      service.scheduledRun(
        USER_ID,
        CONVERSATION_ID,
        {
          prompt: 'اكتب ملخصاً.',
          kind: 'digest',
          ceiling: 1,
          meter,
          timeoutMs: 5_000,
        },
        TURN_CONTEXT
      )
    );

    // No provider call was made: the ceiling was already spent.
    expect(client.calls).toHaveLength(0);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    expect(agent.insertAgentMessage).toHaveBeenCalledWith(CONVERSATION_ID, AGENT_TASK_BUDGET_SPENT);
  });

  it('appends the line to what the model already wrote', async () => {
    const read: ChatAgentTool = {
      name: 'list_habits',
      kind: 'read',
      product: 'habitflow',
      tier: 0,
      description: 'يسرد العادات',
      schema: z.strictObject({}),
      run: vi.fn(async () => ({ habits: [] })),
    };
    const client = scriptedClient([
      [...textStream('لا أستطيع المتابعة.'), toolCall('list_habits', {})],
    ]);
    const { service, agent } = makeService({
      client,
      resolveTool: () => read,
    });
    const meter = createAgentTaskMeter({ tokens: 1_000_000, toolCalls: 0, remoteCalls: 0 });

    await collect(
      service.scheduledRun(
        USER_ID,
        CONVERSATION_ID,
        {
          prompt: 'اكتب ملخصاً.',
          kind: 'digest',
          ceiling: 1,
          meter,
          timeoutMs: 5_000,
        },
        TURN_CONTEXT
      )
    );

    // The tool call crossed the call ceiling, so the run stopped before the
    // second provider round; the model's first words and the line are the digest.
    expect(client.calls).toHaveLength(1);
    const body = agent.insertAgentMessage.mock.calls.at(-1)?.[1] ?? '';
    expect(body).toContain('لا أستطيع المتابعة.');
    expect(body).toContain(AGENT_TASK_BUDGET_SPENT);
  });
});

describe('the runner says a line without a model', () => {
  it('writes the reminder sentence verbatim', async () => {
    const { service, agent } = makeService();

    await expect(service.say(CONVERSATION_ID, 'اشرب الماء.')).resolves.toEqual({
      id: 'message-2',
    });
    expect(agent.insertAgentMessage).toHaveBeenCalledWith(CONVERSATION_ID, 'اشرب الماء.');
  });
});
