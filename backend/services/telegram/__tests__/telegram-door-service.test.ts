import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { TelegramBotClient } from '@/backend/clients/telegram/telegram-bot-client';
import type { Database } from '@/backend/models/database.types';
import type {
  TelegramOutboxRecord,
  TelegramRepository,
  TelegramUpdateRecord,
} from '@/backend/repositories/telegram/telegram-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import { TELEGRAM_DOOR_COPY } from '@/backend/services/telegram/telegram-door-copy';
import {
  parseTelegramCommand,
  telegramClientId,
  TelegramDoorService,
  type TelegramDoorDeps,
} from '@/backend/services/telegram/telegram-door-service';

const NOW = new Date('2026-12-23T12:00:00.000Z');

function update(overrides: Partial<TelegramUpdateRecord> = {}): TelegramUpdateRecord {
  return {
    updateId: 100,
    chatId: 500,
    telegramUserId: 500,
    username: 'member',
    messageId: 7,
    body: 'مرحبا',
    turnId: null,
    ...overrides,
  };
}

function fakeRepo(overrides: Partial<TelegramRepository> = {}): TelegramRepository {
  return {
    findLinkByUser: vi.fn(async () => null),
    findLinkByChat: vi.fn(async () => null),
    findLinkByTelegramUser: vi.fn(async () => null),
    pendingCodeExpiry: vi.fn(async () => null),
    replaceCode: vi.fn(async () => undefined),
    redeemCode: vi.fn(async () => ({ ok: true as const, userId: 'user-1' })),
    deleteLink: vi.fn(async () => undefined),
    claimUpdate: vi.fn(async () => null),
    setUpdateTurn: vi.fn(async () => undefined),
    markUpdateProcessed: vi.fn(async () => undefined),
    enqueueOutbox: vi.fn(async () => undefined),
    claimOutbox: vi.fn(async () => []),
    markOutboxSent: vi.fn(async () => undefined),
    markOutboxRetry: vi.fn(async () => undefined),
    markOutboxFailed: vi.fn(async () => undefined),
    findUpdateByTurnId: vi.fn(async () => null),
    markAnswerSent: vi.fn(async () => undefined),
    wakeDoor: vi.fn(async () => undefined),
    ...overrides,
  } as TelegramRepository;
}

function session(): AgentTurnSession {
  return {
    supabase: {} as SupabaseClient<Database>,
    release: vi.fn(async () => undefined),
  };
}

function makeService(overrides: Partial<TelegramDoorDeps> = {}) {
  const bot: TelegramBotClient = {
    sendMessage: vi.fn(async () => 'ok' as const),
  };
  const deps: TelegramDoorDeps = {
    repo: fakeRepo(),
    link: { redeem: vi.fn(async () => ({ ok: true as const, userId: 'user-1' })) },
    bot,
    openSession: vi.fn(async () => session()),
    ensureAssistantThread: vi.fn(async () => 'thread-1'),
    startTurn: vi.fn(async () => 'turn-1'),
    stopTurn: vi.fn(async () => false),
    now: () => NOW,
    ...overrides,
  };
  return { service: new TelegramDoorService(deps), deps };
}

describe('parseTelegramCommand', () => {
  it('reads a command with its payload', () => {
    expect(parseTelegramCommand('/start abc_DEF-123')).toEqual({
      command: 'start',
      payload: 'abc_DEF-123',
    });
  });

  it('strips a bot mention and lowercases the command', () => {
    expect(parseTelegramCommand('/STOP@RoyaraqamiaBot')).toEqual({
      command: 'stop',
      payload: '',
    });
  });

  it('treats ordinary text as no command', () => {
    expect(parseTelegramCommand('مرحبا')).toBeNull();
    expect(parseTelegramCommand('/')).toBeNull();
  });
});

describe('telegramClientId', () => {
  it('turns an update id into a stable UUID', () => {
    const id = telegramClientId(229439765);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(telegramClientId(229439765)).toBe(id);
    expect(telegramClientId(229439766)).not.toBe(id);
  });
});

describe('TelegramDoorService updates', () => {
  it('replies with guidance to a bare /start', async () => {
    const repo = fakeRepo({ claimUpdate: vi.fn(async () => update({ body: '/start' })) });
    const { service } = makeService({ repo });
    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.startGuidance);
    expect(repo.markUpdateProcessed).toHaveBeenCalledWith(100);
  });

  it('links on a valid /start code and welcomes the member', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update({ body: '/start raw-code' })),
    });
    const redeem = vi.fn(async () => ({ ok: true as const, userId: 'user-1' }));
    const { service } = makeService({ repo, link: { redeem } });
    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(redeem).toHaveBeenCalledWith('raw-code', {
      telegramUserId: 500,
      chatId: 500,
      username: 'member',
    });
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.linkSuccess);
    expect(repo.markUpdateProcessed).toHaveBeenCalledWith(100);
  });

  it('names a conflict and an invalid code differently', async () => {
    for (const [reason, copy] of [
      ['conflict', TELEGRAM_DOOR_COPY.linkConflict],
      ['invalid', TELEGRAM_DOOR_COPY.linkInvalid],
    ] as const) {
      const repo = fakeRepo({
        claimUpdate: vi.fn(async () => update({ body: '/start raw-code' })),
      });
      const { service } = makeService({
        repo,
        link: { redeem: vi.fn(async () => ({ ok: false as const, reason })) },
      });
      await service.processNextUpdate();
      expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, copy);
    }
  });

  it('refuses an unlinked chat without opening a session', async () => {
    const repo = fakeRepo({ claimUpdate: vi.fn(async () => update()) });
    const openSession = vi.fn(async () => session());
    const { service } = makeService({ repo, openSession });
    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.notLinked);
    expect(openSession).not.toHaveBeenCalled();
    expect(repo.markUpdateProcessed).toHaveBeenCalledWith(100);
  });

  it('refuses a chat whose telegram user does not match the stored link', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update({ telegramUserId: 999 })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: 'member',
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const openSession = vi.fn(async () => session());
    const { service } = makeService({ repo, openSession });
    await service.processNextUpdate();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.notLinked);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('starts a turn in the general thread with the update client id', async () => {
    const link = {
      userId: 'user-1',
      telegramUserId: 500,
      chatId: 500,
      username: 'member',
      deliverReminders: true,
      linkedAt: NOW.toISOString(),
    };
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update()),
      findLinkByChat: vi.fn(async () => link),
    });
    const runSession = session();
    const openSession = vi.fn(async () => runSession);
    const ensureAssistantThread = vi.fn(async () => 'thread-1');
    const startTurn = vi.fn(async () => 'turn-9');
    const { service } = makeService({
      repo,
      openSession,
      ensureAssistantThread,
      startTurn,
    });

    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(ensureAssistantThread).toHaveBeenCalledWith(runSession.supabase, 'user-1');
    expect(startTurn).toHaveBeenCalledWith(
      runSession.supabase,
      'user-1',
      'thread-1',
      'مرحبا',
      telegramClientId(100)
    );
    expect(repo.setUpdateTurn).toHaveBeenCalledWith(100, 'turn-9');
    expect(repo.markUpdateProcessed).toHaveBeenCalledWith(100);
    expect(runSession.release).toHaveBeenCalled();
  });

  it('answers a refused turn with the same sentence the app would show', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update()),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const { service } = makeService({
      repo,
      startTurn: vi.fn(async () => {
        throw new ChatAgentError(409, 'هناك رد قيد التشغيل');
      }),
    });
    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, 'هناك رد قيد التشغيل');
    expect(repo.setUpdateTurn).not.toHaveBeenCalled();
    expect(repo.markUpdateProcessed).toHaveBeenCalledWith(100);
  });

  it('leaves the update for a retry when no session can be opened', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update()),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const { service } = makeService({ repo, openSession: vi.fn(async () => null) });
    await expect(service.processNextUpdate()).resolves.toBe('retrying');
    expect(repo.markUpdateProcessed).not.toHaveBeenCalled();
  });

  it('answers /unlink with guidance to the account page', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => update({ body: '/unlink' })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const { service } = makeService({ repo });
    await service.processNextUpdate();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.unlinkGuidance);
  });

  it('stops the open turn on /stop and says which outcome happened', async () => {
    const link = {
      userId: 'user-1',
      telegramUserId: 500,
      chatId: 500,
      username: null,
      deliverReminders: true,
      linkedAt: NOW.toISOString(),
    };
    for (const stopped of [true, false]) {
      const repo = fakeRepo({
        claimUpdate: vi.fn(async () => update({ body: '/stop' })),
        findLinkByChat: vi.fn(async () => link),
      });
      const { service } = makeService({ repo, stopTurn: vi.fn(async () => stopped) });
      await service.processNextUpdate();
      expect(repo.enqueueOutbox).toHaveBeenCalledWith(
        500,
        stopped ? TELEGRAM_DOOR_COPY.stopStopped : TELEGRAM_DOOR_COPY.stopNone
      );
    }
  });
});

describe('TelegramDoorService replies and delivery', () => {
  it('queues a settled turn answer back to the originating chat', async () => {
    const repo = fakeRepo({
      findUpdateByTurnId: vi.fn(async () => ({
        updateId: 100,
        chatId: 500,
        answerSentAt: null,
      })),
    });
    const { service } = makeService({ repo });
    await service.replyForTurn('turn-9', { ok: true, text: ' الجواب ' });
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, 'الجواب');
    expect(repo.markAnswerSent).toHaveBeenCalledWith(100);
    expect(repo.wakeDoor).toHaveBeenCalled();
  });

  it('sends one failure line when the turn failed', async () => {
    const repo = fakeRepo({
      findUpdateByTurnId: vi.fn(async () => ({
        updateId: 100,
        chatId: 500,
        answerSentAt: null,
      })),
    });
    const { service } = makeService({ repo });
    await service.replyForTurn('turn-9', { ok: false, text: '' });
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.turnFailed);
  });

  it('ignores a turn that did not come from Telegram or already got its answer', async () => {
    for (const row of [null, { updateId: 100, chatId: 500, answerSentAt: NOW.toISOString() }]) {
      const repo = fakeRepo({ findUpdateByTurnId: vi.fn(async () => row) });
      const { service } = makeService({ repo });
      await service.replyForTurn('turn-9', { ok: true, text: 'answer' });
      expect(repo.enqueueOutbox).not.toHaveBeenCalled();
      expect(repo.wakeDoor).not.toHaveBeenCalled();
    }
  });

  it('notifies only a linked chat that opted into reminders', async () => {
    const unlinked = fakeRepo();
    await expect(
      makeService({ repo: unlinked }).service.notifyUser('user-1', 'تذكير')
    ).resolves.toBe(false);

    const optedOut = fakeRepo({
      findLinkByUser: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: false,
        linkedAt: NOW.toISOString(),
      })),
    });
    await expect(
      makeService({ repo: optedOut }).service.notifyUser('user-1', 'تذكير')
    ).resolves.toBe(false);
    expect(optedOut.enqueueOutbox).not.toHaveBeenCalled();

    const linked = fakeRepo({
      findLinkByUser: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    await expect(makeService({ repo: linked }).service.notifyUser('user-1', 'تذكير')).resolves.toBe(
      true
    );
    expect(linked.enqueueOutbox).toHaveBeenCalledWith(500, 'تذكير');
    expect(linked.wakeDoor).toHaveBeenCalled();
  });

  it('drains the outbox: marks sent, retries with backoff, fails permanently', async () => {
    const rows: TelegramOutboxRecord[] = [
      { id: 1, chatId: 500, body: 'a', attempts: 0 },
      { id: 2, chatId: 500, body: 'b', attempts: 0 },
      { id: 3, chatId: 500, body: 'c', attempts: 0 },
    ];
    const repo = fakeRepo({ claimOutbox: vi.fn(async () => rows) });
    const sendMessage = vi
      .fn<TelegramBotClient['sendMessage']>()
      .mockResolvedValueOnce('ok')
      .mockResolvedValueOnce('retry')
      .mockResolvedValueOnce('failed');
    const { service } = makeService({
      repo,
      bot: { sendMessage },
      now: () => NOW,
    });

    await expect(service.deliverOutbox()).resolves.toBe(1);
    expect(repo.markOutboxSent).toHaveBeenCalledWith(1);
    expect(repo.markOutboxRetry).toHaveBeenCalledWith(
      2,
      1,
      new Date(NOW.getTime() + 30_000).toISOString()
    );
    expect(repo.markOutboxFailed).toHaveBeenCalledWith(3, 1);
  });

  it('fails an outbox row after its fifth retry', async () => {
    const repo = fakeRepo({
      claimOutbox: vi.fn(async () => [{ id: 4, chatId: 500, body: 'd', attempts: 4 }]),
    });
    const { service } = makeService({
      repo,
      bot: { sendMessage: vi.fn(async () => 'retry' as const) },
    });
    await service.deliverOutbox();
    expect(repo.markOutboxFailed).toHaveBeenCalledWith(4, 5);
    expect(repo.markOutboxRetry).not.toHaveBeenCalled();
  });
});
