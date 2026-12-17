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
  overrides: {
    kind?: string;
    thread?: unknown;
    existing?: unknown;
    unique?: boolean;
    cap?: boolean;
    plan?: 'free' | 'pro';
    openCount?: number;
    stats?: { queued: number; running: number; oldestWaitMs: number; oldestRunMs: number };
    alert?: ReturnType<typeof vi.fn>;
  } = {}
) {
  const agent = {
    allowance: vi.fn(async () => ({
      ...ALLOWANCE,
      plan: overrides.plan ?? ALLOWANCE.plan,
    })),
    startTurn: vi.fn(async () => {
      if (overrides.unique) {
        throw new RepositoryError('chat.agent.startTurn', { code: '23505' });
      }
      if (overrides.cap) {
        throw new RepositoryError('chat.agent.startTurn', { code: '53402' });
      }
      return 'turn-1';
    }),
    setConversationPhase: vi.fn(async () => undefined),
    findTurnByClientId: vi.fn(async () => overrides.existing ?? null),
    openTurnForThread: vi.fn(async () => null),
    openTurnCount: vi.fn(async () => overrides.openCount ?? 0),
    queueStats: vi.fn(
      async () => overrides.stats ?? { queued: 0, running: 0, oldestWaitMs: 0, oldestRunMs: 0 }
    ),
  };
  const chats = {
    getThreadForTurn: vi.fn(async () =>
      overrides.thread === undefined ? { kind: overrides.kind ?? 'agent' } : overrides.thread
    ),
    sendMessage: vi.fn(async () => MESSAGE),
    listMessages: vi.fn(async () => ({ messages: [MESSAGE], nextCursor: null })),
  };
  const events = { append: vi.fn(async () => 1) };
  const release = vi.fn(async () => undefined);
  const alert = overrides.alert ?? vi.fn();
  const service = new ChatTurnStartService({
    agent: agent as never,
    chats: chats as never,
    events: events as never,
    queue: { poolSize: 16, queueMax: 128, alertPct: 80, metricsMs: 60000 },
    reserve: vi.fn(async () => ({ eventId: 'event-1', release })) as never,
    alert: alert as never,
  });
  return { service, agent, chats, events, release, alert };
}

describe('the POST half of a durable turn (ADR-0233)', () => {
  it('writes the question, opens a queued row, projects waiting, and answers 202 data', async () => {
    const { service, agent, chats, events } = make();

    const result = await service.start('user-1', 'conversation-1', INPUT);

    expect(result).toMatchObject({ turnId: 'turn-1', threadId: 'conversation-1', state: 'queued' });
    expect(chats.sendMessage).toHaveBeenCalledWith('user-1', 'conversation-1', {
      body: 'سؤالي',
      clientId: 'client-1',
    });
    expect(agent.startTurn).toHaveBeenCalledWith('conversation-1', 'user-1', 'سؤالي', {
      clientId: 'client-1',
      usageEventId: 'event-1',
    });
    expect(agent.setConversationPhase).toHaveBeenCalledWith('conversation-1', 'waiting');
    expect(events.append).toHaveBeenCalledWith('turn-1', {
      type: 'phase',
      phase: 'waiting',
      band: 'soon',
    });
  });

  it('writes a shared point and gives it to the turn as context', async () => {
    const { service, agent, chats } = make();
    chats.sendMessage.mockResolvedValueOnce({
      ...(MESSAGE as object),
      location: { latitude: 33.51381, longitude: 36.27653, accuracy: 12, label: 'دمشق' },
    } as never);
    const location = { latitude: 33.51381, longitude: 36.27653, accuracy: 12 };

    await service.start('user-1', 'conversation-1', { body: 'هذا موقعي', location });

    expect(chats.sendMessage).toHaveBeenCalledWith('user-1', 'conversation-1', {
      body: 'هذا موقعي',
      location,
    });
    expect(agent.startTurn).toHaveBeenCalledWith(
      'conversation-1',
      'user-1',
      'هذا موقعي\nشارك العضو موقعه: دمشق (33.51381, 36.27653)',
      { usageEventId: 'event-1' }
    );
  });

  it('writes an attachment-only question with no placeholder caption and keeps the reserved event id', async () => {
    const { service, agent, chats } = make();
    const voice = {
      storagePath: 'conversation-1/voice/file.wav',
      fileName: 'voice-note.wav',
      mimeType: 'audio/wav',
      byteSize: 128,
    };

    await service.start('user-1', 'conversation-1', { attachments: [voice] });

    expect(chats.sendMessage).toHaveBeenCalledWith('user-1', 'conversation-1', {
      attachments: [voice],
    });
    expect(chats.sendMessage).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ body: 'أرسل ملفاً' })
    );
    expect(agent.startTurn).toHaveBeenCalledWith('conversation-1', 'user-1', '', {
      attachments: [voice],
      usageEventId: 'event-1',
    });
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

  it('answers 404 when the thread is gone', async () => {
    const { service, chats } = make({ thread: null });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 404,
      message: 'المحادثة غير موجودة',
    });
    expect(chats.sendMessage).not.toHaveBeenCalled();
  });

  it('refuses a thread that is not the assistant’s', async () => {
    const { service, chats } = make({ kind: 'group' });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 400,
    });
    expect(chats.sendMessage).not.toHaveBeenCalled();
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

describe('admission (#2007)', () => {
  it('refuses a fifth concurrent Pro turn at enqueue with a sentence, not a queue row', async () => {
    const { service, chats, agent, release } = make({ plan: 'pro', openCount: 4 });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 429,
      message: 'نور مشغولة الآن، حاول بعد قليل.',
    });
    expect(chats.sendMessage).not.toHaveBeenCalled();
    expect(agent.startTurn).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('maps the concurrency trigger to the same refusal if the check races', async () => {
    const { service, release } = make({ cap: true });

    await expect(service.start('user-1', 'conversation-1', INPUT)).rejects.toMatchObject({
      status: 429,
      message: 'نور مشغولة الآن، حاول بعد قليل.',
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('answers 429 with the allowance sentence when the queue is full, before reserving', async () => {
    const { service, chats, agent, release } = make({
      stats: { queued: 120, running: 10, oldestWaitMs: 0, oldestRunMs: 0 },
    });

    const failure = await service.start('user-1', 'conversation-1', INPUT).catch((error) => error);
    expect(failure).toMatchObject({ status: 429 });
    expect(failure.message).toMatch(/^وصلت إلى حد اليوم\. يعود الحد بعد /);
    expect(chats.sendMessage).not.toHaveBeenCalled();
    expect(agent.startTurn).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('broadens the waiting band as the queue grows without drawing an exact position', async () => {
    const { service, events } = make({
      stats: { queued: 100, running: 16, oldestWaitMs: 0, oldestRunMs: 0 },
    });

    await service.start('user-1', 'conversation-1', INPUT);

    expect(events.append).toHaveBeenCalledWith('turn-1', {
      type: 'phase',
      phase: 'waiting',
      band: 'long',
    });
  });

  it('warns and alerts the operator once the turn crosses the ceiling threshold', async () => {
    const alert = vi.fn();
    const { service, agent } = make({ alert });
    agent.allowance.mockResolvedValue({ ...ALLOWANCE, project: { used: 79, limit: 100 } });

    await service.start('user-1', 'conversation-1', INPUT);

    expect(alert).toHaveBeenCalledWith({
      used: 80,
      limit: 100,
      resetsAt: ALLOWANCE.resetsAt,
    });
  });
});
