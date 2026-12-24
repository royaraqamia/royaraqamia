import { describe, it, expect, vi } from 'vitest';

import type { TelegramRepository } from '@/backend/repositories/telegram/telegram-repository';
import { TELEGRAM_LINK_SERVER_COPY } from '@/backend/services/telegram/telegram-link-copy';
import {
  hashTelegramCode,
  TELEGRAM_LINK_TTL_MINUTES,
  TelegramLinkError,
  TelegramLinkService,
} from '@/backend/services/telegram/telegram-link-service';

type Repo = Pick<
  TelegramRepository,
  | 'findLinkByUser'
  | 'pendingCodeExpiry'
  | 'replaceCode'
  | 'redeemCode'
  | 'setDeliverReminders'
  | 'deleteLink'
>;

function makeRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    findLinkByUser: vi.fn(async () => null),
    pendingCodeExpiry: vi.fn(async () => null),
    replaceCode: vi.fn(async () => undefined),
    redeemCode: vi.fn(async () => ({ ok: true as const, userId: 'user-1' })),
    setDeliverReminders: vi.fn(async () => true),
    deleteLink: vi.fn(async () => undefined),
    ...overrides,
  };
}

const NOW = new Date('2026-12-23T12:00:00.000Z');

describe('TelegramLinkService', () => {
  it('reports off when there is no link and no pending code', async () => {
    const service = new TelegramLinkService({
      repo: makeRepo(),
      botUsername: 'RoyaraqamiaBot',
      now: () => NOW,
    });
    await expect(service.status('user-1')).resolves.toEqual({ state: 'off' });
  });

  it('reports pending with the code expiry before a link exists', async () => {
    const expiresAt = new Date(NOW.getTime() + 60_000).toISOString();
    const service = new TelegramLinkService({
      repo: makeRepo({ pendingCodeExpiry: vi.fn(async () => expiresAt) }),
      botUsername: 'RoyaraqamiaBot',
    });
    await expect(service.status('user-1')).resolves.toEqual({ state: 'pending', expiresAt });
  });

  it('reports the linked handle and time when the server row exists', async () => {
    const service = new TelegramLinkService({
      repo: makeRepo({
        findLinkByUser: vi.fn(async () => ({
          userId: 'user-1',
          telegramUserId: 42,
          chatId: 42,
          username: 'member',
          deliverReminders: true,
          linkedAt: NOW.toISOString(),
        })),
      }),
      botUsername: 'RoyaraqamiaBot',
    });
    await expect(service.status('user-1')).resolves.toEqual({
      state: 'linked',
      username: 'member',
      linkedAt: NOW.toISOString(),
      deliverReminders: true,
    });
  });

  it('refuses to start when the bot username is not configured', async () => {
    const repo = makeRepo();
    const service = new TelegramLinkService({ repo, now: () => NOW });
    await expect(service.start('user-1')).rejects.toMatchObject({
      status: 503,
      code: 'not_configured',
      message: TELEGRAM_LINK_SERVER_COPY.telegramNotConfigured,
    });
    expect(repo.replaceCode).not.toHaveBeenCalled();
  });

  it('stores a hashed one-time code and returns a deep link with the raw code', async () => {
    const repo = makeRepo();
    const service = new TelegramLinkService({
      repo,
      botUsername: '@RoyaraqamiaBot',
      now: () => NOW,
      createCode: () => 'raw-code',
    });
    const status = await service.start('user-1');

    const expiresAt = new Date(NOW.getTime() + TELEGRAM_LINK_TTL_MINUTES * 60_000).toISOString();
    expect(status).toEqual({
      state: 'pending',
      expiresAt,
      deepLink: 'https://t.me/RoyaraqamiaBot?start=raw-code',
    });
    expect(repo.replaceCode).toHaveBeenCalledWith(
      'user-1',
      hashTelegramCode('raw-code'),
      expiresAt
    );
  });

  it('does not mint a second code when the member is already linked', async () => {
    const repo = makeRepo({
      findLinkByUser: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 42,
        chatId: 42,
        username: null,
        deliverReminders: true,
        linkedAt: NOW.toISOString(),
      })),
    });
    const service = new TelegramLinkService({ repo, botUsername: 'RoyaraqamiaBot' });
    await expect(service.start('user-1')).resolves.toMatchObject({ state: 'linked' });
    expect(repo.replaceCode).not.toHaveBeenCalled();
  });

  it('unlinks by deleting the server row and returns off', async () => {
    const repo = makeRepo();
    const service = new TelegramLinkService({ repo, botUsername: 'RoyaraqamiaBot' });
    await expect(service.unlink('user-1')).resolves.toEqual({ state: 'off' });
    expect(repo.deleteLink).toHaveBeenCalledWith('user-1');
  });

  it('redeems by hashing the code the bot received', async () => {
    const repo = makeRepo();
    const service = new TelegramLinkService({ repo, now: () => NOW });
    await service.redeem('raw-code', {
      telegramUserId: 42,
      chatId: 42,
      username: 'member',
    });
    expect(repo.redeemCode).toHaveBeenCalledWith({
      codeHash: hashTelegramCode('raw-code'),
      telegramUserId: 42,
      chatId: 42,
      username: 'member',
      nowIso: NOW.toISOString(),
    });
  });

  it('carries the status and code on a refusal error', () => {
    const error = new TelegramLinkError(503, 'not_configured', 'off');
    expect(error.status).toBe(503);
    expect(error.code).toBe('not_configured');
  });
});

describe('TelegramLinkService delivery preference', () => {
  it('updates reminder delivery and returns the new linked status', async () => {
    const repo = makeRepo({
      findLinkByUser: vi.fn(async () => ({
        userId: 'user-1',
        telegramUserId: 42,
        chatId: 42,
        username: 'member',
        deliverReminders: false,
        linkedAt: NOW.toISOString(),
      })),
    });
    const service = new TelegramLinkService({ repo });
    const status = await service.setDelivery('user-1', false);
    expect(repo.setDeliverReminders).toHaveBeenCalledWith('user-1', false);
    expect(status).toMatchObject({ state: 'linked', deliverReminders: false });
  });

  it('refuses to set delivery when there is no active link', async () => {
    const repo = makeRepo({ setDeliverReminders: vi.fn(async () => false) });
    const service = new TelegramLinkService({ repo });
    await expect(service.setDelivery('user-1', true)).rejects.toMatchObject({
      status: 409,
      code: 'not_linked',
    });
  });
});
