import { describe, it, expect, vi } from 'vitest';

import {
  createTelegramMemberBotClient,
  telegramUploadTarget,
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
    await expect(bot.sendMessage(42, 'hello')).resolves.toEqual({ result: 'retry' });
  });

  it('sends each piece to the bot endpoint', async () => {
    const doFetch = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200));
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    await expect(bot.sendMessage(42, 'hello')).resolves.toEqual({ result: 'ok' });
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
      await expect(bot.sendMessage(42, 'hello')).resolves.toEqual({ result: 'retry' });
    }
  });

  it('fails permanently on a 400 from Telegram', async () => {
    const bot = createTelegramMemberBotClient({
      token: 'tok',
      fetch: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(400)),
    });
    await expect(bot.sendMessage(42, 'hello')).resolves.toEqual({ result: 'failed' });
  });

  it('parses the message id and attaches reply markup to the last piece', async () => {
    const doFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 55 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    const markup = { inline_keyboard: [[{ text: 'ok', callback_data: 'a:c:x' }]] };
    const outcome = await bot.sendMessage(42, 'a'.repeat(9000), { replyMarkup: markup });

    expect(outcome).toEqual({ result: 'ok', messageId: 55 });
    expect(doFetch).toHaveBeenCalledTimes(3);
    const first = JSON.parse(String(doFetch.mock.calls[0]?.[1]?.body));
    const last = JSON.parse(String(doFetch.mock.calls[2]?.[1]?.body));
    expect(first.reply_markup).toBeUndefined();
    expect(last.reply_markup).toEqual(markup);
  });

  it('clears the inline keyboard with editMessageReplyMarkup', async () => {
    const doFetch = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200));
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    await bot.clearInlineKeyboard(42, 55);
    expect(String(doFetch.mock.calls[0]?.[0])).toContain('/bottok/editMessageReplyMarkup');
    const body = JSON.parse(String(doFetch.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({
      chat_id: 42,
      message_id: 55,
      reply_markup: { inline_keyboard: [] },
    });
  });

  it('stops at the first failed piece of a long answer', async () => {
    const doFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200))
      .mockResolvedValueOnce(jsonResponse(400));
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    const long = 'a'.repeat(9000);
    await expect(bot.sendMessage(42, long)).resolves.toEqual({ result: 'failed' });
    expect(doFetch).toHaveBeenCalledTimes(2);
  });
});

/** Compile-time check that the injected sender keeps the interface. */
const _bot: TelegramBotClient = createTelegramMemberBotClient();
void _bot;

describe('telegramUploadTarget', () => {
  it('maps image, audio, video and file media to Bot API methods', () => {
    const bytes = new Uint8Array([1]);
    expect(telegramUploadTarget({ kind: 'image', mimeType: 'image/png', bytes })).toEqual({
      method: 'sendPhoto',
      field: 'photo',
    });
    expect(telegramUploadTarget({ kind: 'audio', mimeType: 'audio/mpeg', bytes })).toEqual({
      method: 'sendAudio',
      field: 'audio',
    });
    expect(telegramUploadTarget({ kind: 'audio', mimeType: 'audio/ogg', bytes })).toEqual({
      method: 'sendVoice',
      field: 'voice',
    });
    expect(telegramUploadTarget({ kind: 'video', mimeType: 'video/mp4', bytes })).toEqual({
      method: 'sendVideo',
      field: 'video',
    });
    expect(telegramUploadTarget({ kind: 'file', mimeType: 'application/pdf', bytes })).toEqual({
      method: 'sendDocument',
      field: 'document',
    });
    expect(
      telegramUploadTarget({
        kind: 'image',
        mimeType: 'image/png',
        bytes: new Uint8Array(10 * 1024 * 1024 + 1),
      })
    ).toEqual({ method: 'sendDocument', field: 'document' });
  });
});

describe('Telegram bot media', () => {
  it('uploads media as multipart and reports the message id', async () => {
    const doFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    const outcome = await bot.sendMedia(42, {
      bytes: new Uint8Array([1, 2, 3]),
      fileName: 'pic.png',
      mimeType: 'image/png',
      kind: 'image',
    });
    expect(outcome).toEqual({ result: 'ok', messageId: 77 });
    expect(String(doFetch.mock.calls[0]?.[0])).toContain('/bottok/sendPhoto');
    expect(doFetch.mock.calls[0]?.[1]?.body).toBeInstanceOf(FormData);
  });

  it('downloads a Telegram file by id', async () => {
    const doFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, result: { file_path: 'voice/a.oga' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([7, 8, 9]), {
          status: 200,
          headers: { 'content-type': 'audio/ogg' },
        })
      );
    const bot = createTelegramMemberBotClient({ token: 'tok', fetch: doFetch });
    const file = await bot.downloadFile('file-1');
    expect(file?.bytes).toEqual(new Uint8Array([7, 8, 9]));
    expect(String(doFetch.mock.calls[1]?.[0])).toContain('/file/bottok/voice/a.oga');
  });
});
