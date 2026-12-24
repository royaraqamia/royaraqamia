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
  parseActionCallback,
  parseTelegramCommand,
  telegramClientId,
  TelegramDoorService,
  type TelegramDoorDeps,
} from '@/backend/services/telegram/telegram-door-service';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';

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
    mediaKind: null,
    fileId: null,
    mediaMime: null,
    mediaDuration: null,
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
    findTurnConversationId: vi.fn(async () => 'thread-1'),
    proposedActionsSince: vi.fn(async () => []),
    findActionConversation: vi.fn(async () => null),
    actionMessageMedia: vi.fn(async () => []),
    claimCallback: vi.fn(async () => null),
    markCallbackProcessed: vi.fn(async () => undefined),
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

function action(status: ChatAgentAction['status'] = 'applied'): ChatAgentAction {
  return {
    id: 'action-1',
    conversationId: 'thread-1',
    messageId: 'message-1',
    tool: 'create_note',
    args: {},
    status,
    result: null,
    createdAt: NOW.toISOString(),
    resolvedAt: NOW.toISOString(),
    resolvedBy: 'user-1',
  };
}

function makeService(overrides: Partial<TelegramDoorDeps> = {}) {
  const bot: TelegramBotClient = {
    sendMessage: vi.fn(async () => ({ result: 'ok' as const })),
    sendMedia: vi.fn(async () => ({ result: 'ok' as const })),
    clearInlineKeyboard: vi.fn(async () => undefined),
    downloadFile: vi.fn(async () => null),
  };
  const deps: TelegramDoorDeps = {
    repo: fakeRepo(),
    link: { redeem: vi.fn(async () => ({ ok: true as const, userId: 'user-1' })) },
    bot,
    openSession: vi.fn(async () => session()),
    ensureAssistantThread: vi.fn(async () => 'thread-1'),
    startTurn: vi.fn(async () => 'turn-1'),
    stopTurn: vi.fn(async () => false),
    downloadAttachment: vi.fn(async () => null),
    confirmAction: vi.fn(async () => action('applied')),
    rejectAction: vi.fn(async () => action('rejected')),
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
      telegramClientId(100),
      undefined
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
        receivedAt: NOW.toISOString(),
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
        receivedAt: NOW.toISOString(),
      })),
    });
    const { service } = makeService({ repo });
    await service.replyForTurn('turn-9', { ok: false, text: '' });
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.turnFailed);
  });

  it('ignores a turn that did not come from Telegram or already got its answer', async () => {
    for (const row of [
      null,
      {
        updateId: 100,
        chatId: 500,
        answerSentAt: NOW.toISOString(),
        receivedAt: NOW.toISOString(),
      },
    ]) {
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
      { id: 1, chatId: 500, body: 'a', attempts: 0, replyMarkup: null, media: [] },
      { id: 2, chatId: 500, body: 'b', attempts: 0, replyMarkup: null, media: [] },
      { id: 3, chatId: 500, body: 'c', attempts: 0, replyMarkup: null, media: [] },
    ];
    const repo = fakeRepo({ claimOutbox: vi.fn(async () => rows) });
    const sendMessage = vi
      .fn<TelegramBotClient['sendMessage']>()
      .mockResolvedValueOnce({ result: 'ok', messageId: 11 })
      .mockResolvedValueOnce({ result: 'retry' })
      .mockResolvedValueOnce({ result: 'failed' });
    const { service } = makeService({
      repo,
      bot: {
        sendMessage,
        sendMedia: vi.fn(async () => ({ result: 'ok' as const })),
        clearInlineKeyboard: vi.fn(async () => undefined),
        downloadFile: vi.fn(async () => null),
      },
      now: () => NOW,
    });

    await expect(service.deliverOutbox()).resolves.toBe(1);
    expect(repo.markOutboxSent).toHaveBeenCalledWith(1, 11);
    expect(repo.markOutboxRetry).toHaveBeenCalledWith(
      2,
      1,
      new Date(NOW.getTime() + 30_000).toISOString()
    );
    expect(repo.markOutboxFailed).toHaveBeenCalledWith(3, 1);
  });

  it('fails an outbox row after its fifth retry', async () => {
    const repo = fakeRepo({
      claimOutbox: vi.fn(async () => [
        { id: 4, chatId: 500, body: 'd', attempts: 4, replyMarkup: null, media: [] },
      ]),
    });
    const { service } = makeService({
      repo,
      bot: {
        sendMessage: vi.fn(async () => ({ result: 'retry' as const })),
        sendMedia: vi.fn(async () => ({ result: 'retry' as const })),
        clearInlineKeyboard: vi.fn(async () => undefined),
        downloadFile: vi.fn(async () => null),
      },
    });
    await service.deliverOutbox();
    expect(repo.markOutboxFailed).toHaveBeenCalledWith(4, 5);
    expect(repo.markOutboxRetry).not.toHaveBeenCalled();
  });
});

describe('TelegramDoorService confirmations', () => {
  it('parses only confirm/reject callback data', () => {
    expect(parseActionCallback('a:c:11111111-2222-3333-4444-555555555555')).toEqual({
      actionId: '11111111-2222-3333-4444-555555555555',
      decision: 'confirm',
    });
    expect(parseActionCallback('a:r:11111111-2222-3333-4444-555555555555')?.decision).toBe(
      'reject'
    );
    expect(parseActionCallback('merge:1')).toBeNull();
    expect(parseActionCallback('a:c:not-a-uuid')).toBeNull();
  });

  it('queues proposals as inline cards before the answer', async () => {
    const repo = fakeRepo({
      findUpdateByTurnId: vi.fn(async () => ({
        updateId: 100,
        chatId: 500,
        answerSentAt: null,
        receivedAt: NOW.toISOString(),
      })),
      proposedActionsSince: vi.fn(async () => [
        { actionId: '11111111-2222-3333-4444-555555555555', body: 'أنشئ ملاحظة' },
      ]),
    });
    const { service } = makeService({ repo });
    await service.replyForTurn('turn-9', { ok: true, text: 'تم الاقتراح.' });

    expect(repo.proposedActionsSince).toHaveBeenCalledWith('thread-1', NOW.toISOString());
    const calls = (repo.enqueueOutbox as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0]?.[0]).toBe(500);
    expect(calls[0]?.[1]).toBe('أنشئ ملاحظة');
    expect(calls[0]?.[2]).toMatchObject({
      inline_keyboard: [
        [
          { callback_data: 'a:c:11111111-2222-3333-4444-555555555555' },
          { callback_data: 'a:r:11111111-2222-3333-4444-555555555555' },
        ],
      ],
    });
    expect(calls[1]?.[1]).toBe('تم الاقتراح.');
  });

  it('confirms a proposal and clears the buttons', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-1',
        chatId: 500,
        telegramUserId: 500,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'proposed',
      })),
    });
    const confirmAction = vi.fn(async () => action('applied'));
    const { service, deps } = makeService({ repo, confirmAction });

    await expect(service.processNextCallback()).resolves.toBe('done');
    expect(confirmAction).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      'thread-1',
      '11111111-2222-3333-4444-555555555555'
    );
    expect(deps.bot.clearInlineKeyboard).toHaveBeenCalledWith(500, 77);
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.actionApplied);
    expect(repo.markCallbackProcessed).toHaveBeenCalledWith('cb-1');
  });

  it('rejects a proposal without running it', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-2',
        chatId: 500,
        telegramUserId: 500,
        messageId: null,
        data: 'a:r:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'proposed',
      })),
    });
    const confirmAction = vi.fn();
    const { service, deps } = makeService({ repo, confirmAction });

    await expect(service.processNextCallback()).resolves.toBe('done');
    expect(confirmAction).not.toHaveBeenCalled();
    expect(deps.confirmAction).not.toHaveBeenCalled();
    expect(deps.rejectAction).toHaveBeenCalled();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.actionRejected);
  });

  it('refuses a callback from an unlinked or mismatched chat', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-3',
        chatId: 500,
        telegramUserId: 999,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
    });
    const { service } = makeService({ repo });
    await expect(service.processNextCallback()).resolves.toBe('done');
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.notLinked);
    expect(repo.findActionConversation).not.toHaveBeenCalled();
  });

  it('says an already resolved action was handled, and clears the buttons', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-4',
        chatId: 500,
        telegramUserId: 500,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'applied',
      })),
    });
    const { service, deps } = makeService({ repo });
    await expect(service.processNextCallback()).resolves.toBe('done');
    expect(deps.confirmAction).not.toHaveBeenCalled();
    expect(deps.bot.clearInlineKeyboard).toHaveBeenCalledWith(500, 77);
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.actionAlreadyResolved);
  });

  it('sends a failed action its own reason sentence', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-5',
        chatId: 500,
        telegramUserId: 500,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'proposed',
      })),
    });
    const { service } = makeService({
      repo,
      confirmAction: vi.fn(async () => ({
        ...action('failed'),
        result: { error: 'بلغت الحد الأقصى' },
      })),
    });
    await service.processNextCallback();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, 'بلغت الحد الأقصى');
  });

  it('passes the outbox reply markup to the bot', async () => {
    const markup = { inline_keyboard: [[{ text: 'ok', callback_data: 'a:c:x' }]] };
    const repo = fakeRepo({
      claimOutbox: vi.fn(async () => [
        { id: 9, chatId: 500, body: 'card', attempts: 0, replyMarkup: markup, media: [] },
      ]),
    });
    const sendMessage = vi.fn(async () => ({ result: 'ok' as const }));
    const { service } = makeService({
      repo,
      bot: {
        sendMessage,
        sendMedia: vi.fn(async () => ({ result: 'ok' as const })),
        clearInlineKeyboard: vi.fn(async () => undefined),
        downloadFile: vi.fn(async () => null),
      },
    });
    await service.deliverOutbox();
    expect(sendMessage).toHaveBeenCalledWith(500, 'card', { replyMarkup: markup });
  });
});

describe('TelegramDoorService media', () => {
  function voiceUpdate(): TelegramUpdateRecord {
    return update({
      body: '',
      mediaKind: 'voice',
      fileId: 'file-1',
      mediaMime: 'audio/ogg',
      mediaDuration: 4,
    });
  }

  it('downloads an inbound voice note, uploads it and opens the turn with it', async () => {
    const uploaded: { path?: string; bytes?: Uint8Array; contentType?: string } = {};
    const supabase = {
      storage: {
        from: () => ({
          upload: vi.fn(
            async (path: string, bytes: Uint8Array, options: { contentType: string }) => {
              uploaded.path = path;
              uploaded.bytes = bytes;
              uploaded.contentType = options.contentType;
              return { error: null };
            }
          ),
        }),
      },
    } as never;
    const runSession = { supabase, release: vi.fn(async () => undefined) };
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => voiceUpdate()),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const downloadFile = vi.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      filePath: 'voice/file_1.oga',
    }));
    const startTurn = vi.fn(async () => 'turn-1');
    const { service } = makeService({
      repo,
      openSession: vi.fn(async () => runSession),
      startTurn,
      bot: {
        sendMessage: vi.fn(async () => ({ result: 'ok' as const })),
        sendMedia: vi.fn(async () => ({ result: 'ok' as const })),
        clearInlineKeyboard: vi.fn(async () => undefined),
        downloadFile,
      },
    });

    await expect(service.processNextUpdate()).resolves.toBe('done');
    expect(downloadFile).toHaveBeenCalledWith('file-1');
    expect(uploaded.path).toMatch(/^thread-1\/[0-9a-f-]{36}\/file\.ogg$/);
    expect(uploaded.contentType).toBe('audio/ogg');
    expect(startTurn).toHaveBeenCalledWith(
      supabase,
      'user-1',
      'thread-1',
      '',
      telegramClientId(100),
      [
        expect.objectContaining({
          storagePath: uploaded.path,
          mimeType: 'audio/ogg',
          byteSize: 3,
        }),
      ]
    );
    expect(repo.setUpdateTurn).toHaveBeenCalledWith(100, 'turn-1');
  });

  it('answers a voice note longer than ten minutes without opening a turn', async () => {
    const repo = fakeRepo({
      claimUpdate: vi.fn(async () => voiceUpdateWithDuration(601)),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const startTurn = vi.fn();
    const { service } = makeService({ repo, startTurn });
    await service.processNextUpdate();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.voiceTooLong);
    expect(startTurn).not.toHaveBeenCalled();
  });

  it('queues generated media with the answer and sends it before the text', async () => {
    const repo = fakeRepo({
      findUpdateByTurnId: vi.fn(async () => ({
        updateId: 100,
        chatId: 500,
        answerSentAt: null,
        receivedAt: NOW.toISOString(),
      })),
    });
    const { service } = makeService({ repo });
    await service.replyForTurn('turn-9', {
      ok: true,
      text: 'هذه الصورة',
      media: [
        {
          kind: 'image',
          url: '/api/chats/media?conversationId=thread-1&path=thread-1/generated/a.png',
          mimeType: 'image/png',
          fileName: 'a.png',
        },
      ],
    });
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, 'هذه الصورة', undefined, [
      {
        storagePath: 'thread-1/generated/a.png',
        kind: 'image',
        mimeType: 'image/png',
        fileName: 'a.png',
      },
    ]);
  });

  it('uploads outbox media bytes and then sends the text', async () => {
    const repo = fakeRepo({
      claimOutbox: vi.fn(async () => [
        {
          id: 12,
          chatId: 500,
          body: 'text after media',
          attempts: 0,
          replyMarkup: null,
          media: [
            {
              storagePath: 'thread-1/generated/a.png',
              kind: 'image' as const,
              mimeType: 'image/png',
              fileName: 'a.png',
            },
          ],
        },
      ]),
    });
    const sendMedia = vi.fn(async () => ({ result: 'ok' as const, messageId: 31 }));
    const sendMessage = vi.fn(async () => ({ result: 'ok' as const, messageId: 32 }));
    const { service } = makeService({
      repo,
      downloadAttachment: vi.fn(async () => new Uint8Array([9, 8])),
      bot: {
        sendMessage,
        sendMedia,
        clearInlineKeyboard: vi.fn(async () => undefined),
        downloadFile: vi.fn(async () => null),
      },
    });
    await expect(service.deliverOutbox()).resolves.toBe(1);
    expect(sendMedia).toHaveBeenCalledWith(500, {
      bytes: new Uint8Array([9, 8]),
      fileName: 'a.png',
      mimeType: 'image/png',
      kind: 'image',
    });
    expect(sendMessage).toHaveBeenCalledWith(500, 'text after media', undefined);
    expect(repo.markOutboxSent).toHaveBeenCalledWith(12, 32);
  });

  it('sends media attached by a confirmed proposal', async () => {
    const repo = fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-media',
        chatId: 500,
        telegramUserId: 500,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'proposed',
      })),
      actionMessageMedia: vi.fn(async () => [
        {
          kind: 'audio' as const,
          url: '/api/chats/media?conversationId=thread-1&path=thread-1/generated/a.mp3',
          mimeType: 'audio/mpeg',
          fileName: 'a.mp3',
        },
      ]),
    });
    const { service } = makeService({ repo });
    await service.processNextCallback();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(
      500,
      TELEGRAM_DOOR_COPY.actionApplied,
      undefined,
      [
        {
          storagePath: 'thread-1/generated/a.mp3',
          kind: 'audio',
          mimeType: 'audio/mpeg',
          fileName: 'a.mp3',
        },
      ]
    );
  });
});

function voiceUpdateWithDuration(duration: number): TelegramUpdateRecord {
  return update({
    body: '',
    mediaKind: 'voice',
    fileId: 'file-long',
    mediaMime: 'audio/ogg',
    mediaDuration: duration,
  });
}

describe('TelegramDoorService MCP connect links', () => {
  function connectCallbackRepo() {
    return fakeRepo({
      claimCallback: vi.fn(async () => ({
        callbackId: 'cb-connect',
        chatId: 500,
        telegramUserId: 500,
        messageId: 77,
        data: 'a:c:11111111-2222-3333-4444-555555555555',
      })),
      findLinkByChat: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 500,
        chatId: 500,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
      findActionConversation: vi.fn(async () => ({
        conversationId: 'thread-1',
        status: 'proposed',
      })),
    });
  }

  it('sends the consent link as a URL button after confirming connect_app', async () => {
    const repo = connectCallbackRepo();
    const consent = 'https://provider.example/oauth/authorize?client_id=abc&state=def';
    const { service, deps } = makeService({
      repo,
      confirmAction: vi.fn(async () => ({
        ...action('applied'),
        tool: 'connect_app',
        result: { app: 'Example', consent_url: consent },
      })),
    });

    await expect(service.processNextCallback()).resolves.toBe('done');
    expect(deps.bot.clearInlineKeyboard).toHaveBeenCalledWith(500, 77);
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(
      500,
      TELEGRAM_DOOR_COPY.connectLinkReady,
      {
        inline_keyboard: [[{ text: TELEGRAM_DOOR_COPY.openConnectButton, url: consent }]],
      },
      []
    );
    expect(repo.markCallbackProcessed).toHaveBeenCalledWith('cb-connect');
  });

  it('falls back to the applied notice when a consent URL is not https', async () => {
    const repo = connectCallbackRepo();
    const { service } = makeService({
      repo,
      confirmAction: vi.fn(async () => ({
        ...action('applied'),
        tool: 'connect_app',
        result: { app: 'Example', consent_url: 'javascript:alert(1)' },
      })),
    });

    await service.processNextCallback();
    expect(repo.enqueueOutbox).toHaveBeenCalledWith(500, TELEGRAM_DOOR_COPY.actionApplied);
  });
});
