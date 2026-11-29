import { describe, expect, it, vi } from 'vitest';

import { RepositoryError } from '@/backend/shared/repository-error';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import { ChatTurnStartService } from '@/backend/services/chat/chat-turn-start-service';

const ALLOWANCE = {
  plan: 'free' as const,
  member: { used: 1, cap: 10 },
  project: { used: 2, limit: 100 },
  resetsAt: '2026-11-30T00:00:00.000Z',
};
const MESSAGE = { id: 'message-1', clientId: 'client-1', senderKind: 'user' } as never;
const INPUT = { body: 'سؤالي', clientId: 'client-1' } as const;

function make(
  overrides: { kind?: string; thread?: unknown; existing?: unknown; unique?: boolean } = {}
) {
  const agent = {
    allowance: vi.fn(async () => ALLOWANCE),
    startTurn: vi.fn(async () => {
      if (overrides.unique) {
        throw new RepositoryError('chat.agent.startTurn', { code: '23505' });
      }
      return 'turn-1';
    }),
    setConversationPhase: vi.fn(async () => undefined),
    findTurnByClientId: vi.fn(async () => overrides.existing ?? null),
    openTurnForThread: vi.fn(async () => null),
  };
  const chats = {
    getThread: vi.fn(async () =>
      overrides.thread === undefined
        ? { id: 'conversation-1', kind: overrides.kind ?? 'agent' }
        : overrides.thread
    ),
    sendMessage: vi.fn(async () => MESSAGE),
    listMessages: vi.fn(async () => ({ messages: [MESSAGE], nextCursor: null })),
  };
  const release = vi.fn(async () => undefined);
  const service = new ChatTurnStartService({
    agent: agent as never,
    chats: chats as never,
    reserve: vi.fn(async () => ({ eventId: 'event-1', release })) as never,
  });
  return { service, agent, chats, release };
}

describe('the POST half of a durable turn (ADR-0233)', () => {
  it('writes the question, opens a queued row, projects waiting, and answers 202 data', async () => {
    const { service, agent, chats } = make();

    const result = await service.start('user-1', 'conversation-1', INPUT);

    expect(result).toMatchObject({ turnId: 'turn-1', threadId: 'conversation-1', state: 'queued' });
    expect(chats.sendMessage).toHaveBeenCalledWith('user-1', 'conversation-1', {
      body: 'سؤالي',
      clientId: 'client-1',
    });
    expect(agent.startTurn).toHaveBeenCalledWith('conversation-1', 'user-1', 'سؤالي', {
      clientId: 'client-1',
    });
    expect(agent.setConversationPhase).toHaveBeenCalledWith('conversation-1', 'waiting');
  });

  it('returns the same turn for a retried client id instead of starting another', async () => {
    const { service, agent, chats } = make({
      existing: { id: 'turn-1', state: 'running' },
    });

    const result = await service.start('user-1', 'conversation-1', INPUT);

    expect(result.turnId).toBe('turn-1');
    expect(agent.startTurn).not.toHaveBeenCalled();
    expect(chats.sendMessage).not.toHaveBeenCalled();
  });

  it('refuses a second send in the same thread with the composer sentence', async () => {
    const { service, release } = make({ unique: true });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 409,
      message: 'لديك ردّ قيد الكتابة في هذه المحادثة. انتظره قبل إرسال سؤال جديد.',
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('refuses before writing the question when the thread already has an open turn', async () => {
    const { service, agent, chats } = make();
    agent.openTurnForThread.mockResolvedValue({ id: 'turn-open', state: 'running' } as never);

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 409,
    });
    expect(chats.sendMessage).not.toHaveBeenCalled();
    expect(agent.startTurn).not.toHaveBeenCalled();
  });

  it('refuses a spent allowance before writing anything', async () => {
    const { service, agent, chats } = make();
    agent.allowance.mockResolvedValue({ ...ALLOWANCE, member: { used: 10, cap: 10 } });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toBeInstanceOf(
      ChatAgentError
    );
    expect(chats.sendMessage).not.toHaveBeenCalled();
    expect(agent.startTurn).not.toHaveBeenCalled();
  });
});
