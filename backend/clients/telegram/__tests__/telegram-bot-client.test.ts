import { describe, it, expect, vi } from 'vitest';

import {
  createTelegramMemberBotClient,
  splitTelegramText,
  type TelegramBotClient,
} from '@/backend/clients/telegram/telegram-bot-client';

function jsonResponse(status: number): Response {
  return new Response(JSON.stringify({ ok: status < 300 }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('splitTelegramText', () => {
  it('returns one piece for a short answer', () => {
    expect(splitTelegramText('  hello  ')).toEqual(['hello']);
  });

  it('returns nothing for empty text', () => {
    expect(splitTelegramText('   ')).toEqual([]);
  });

  it('splits a long answer without losing words', () => {
    const text = Array.from({ length: 60 }, (_, index) => `word${index}`).join(' ');
    const parts = splitTelegramText(text, 50);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(text);
    expect(parts.every((part) => part.length <= 50)).toBe(true);
  });
});

describe('createTelegramMemberBotClient', () => {
  it('keeps the outbox row pending when no token is configured', async () => {
    const bot = createTelegramMemberBotClient({ token: undefined });
    await expect(bot.sendMessage(42, 'hello')).resolves.toBe('retry');
  });

  it('sends each piece to the bot endpoint', async () => {
    const doFetch = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200));
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    await expect(bot.sendMessage(42, 'hello')).resolves.toBe('ok');
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(String(doFetch.mock.calls[0]?.[0])).toContain('/bottok/sendMessage');
    const body = JSON.parse(String(doFetch.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ chat_id: 42, text: 'hello' });
  });

  it('retries on a network failure, 429 and 5xx', async () => {
    for (const failure of [
      () => Promise.reject(new Error('offline')),
      () => Promise.resolve(jsonResponse(429)),
      () => Promise.resolve(jsonResponse(502)),
    ]) {
      const bot = createTelegramMemberBotClient({
        token: 'tok',
        fetch: vi.fn<typeof fetch>().mockImplementation(failure as typeof fetch),
      });
      await expect(bot.sendMessage(42, 'hello')).resolves.toBe('retry');
    }
  });

  it('fails permanently on a 400 from Telegram', async () => {
    const bot = createTelegramMemberBotClient({
      token: 'tok',
      fetch: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(400)),
    });
    await expect(bot.sendMessage(42, 'hello')).resolves.toBe('failed');
  });

  it('stops at the first failed piece of a long answer', async () => {
    const doFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200))
      .mockResolvedValueOnce(jsonResponse(400));
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    const long = 'a'.repeat(9000);
    await expect(bot.sendMessage(42, long)).resolves.toBe('failed');
    expect(doFetch).toHaveBeenCalledTimes(2);
  });
});

/** Compile-time check that the injected sender keeps the interface. */
const _bot: TelegramBotClient = createTelegramMemberBotClient();
void _bot;
