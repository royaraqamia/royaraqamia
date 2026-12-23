import type { ChatMediaKind } from '@/shared/contracts/chat-media-constants';

/** The longest body Telegram accepts in one message. */
export const TELEGRAM_MESSAGE_LIMIT = 4000;

export type TelegramSendResult = 'ok' | 'retry' | 'failed';

export interface TelegramSendOutcome {
  result: TelegramSendResult;
  /** The message id Telegram assigned, when the send succeeded. */
  messageId?: number;
}

export interface TelegramSendOptions {
  /** Inline keyboard or other Bot API reply_markup, attached to the last piece. */
  replyMarkup?: unknown;
}

export interface TelegramMediaUpload {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  kind: ChatMediaKind;
}

/** The image formats sendPhoto accepts; anything else travels as a document. */
const PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const AUDIO_MIME = new Set(['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a']);
const VOICE_MIME = new Set(['audio/ogg', 'audio/opus']);
const VIDEO_MIME = new Set(['video/mp4', 'video/webm']);

/** Which Bot API upload method and multipart field a stored media file uses. */
export function telegramUploadTarget(media: {
  kind: ChatMediaKind;
  mimeType: string;
  bytes: Uint8Array;
}): { method: string; field: string } {
  const mime = media.mimeType.trim().toLowerCase().split(';')[0] ?? '';
  if (media.kind === 'image') {
    if (PHOTO_MIME.has(mime) && media.bytes.byteLength <= 10 * 1024 * 1024) {
      return { method: 'sendPhoto', field: 'photo' };
    }
    return { method: 'sendDocument', field: 'document' };
  }
  if (media.kind === 'audio') {
    if (AUDIO_MIME.has(mime)) return { method: 'sendAudio', field: 'audio' };
    if (VOICE_MIME.has(mime)) return { method: 'sendVoice', field: 'voice' };
    return { method: 'sendDocument', field: 'document' };
  }
  if (media.kind === 'video' && VIDEO_MIME.has(mime)) {
    return { method: 'sendVideo', field: 'video' };
  }
  return { method: 'sendDocument', field: 'document' };
}

/** Splits a long answer into Telegram-sized pieces without cutting a word. */
export function splitTelegramText(text: string, limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];

  const chunks: string[] = [];
  let rest = trimmed;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(' ', limit);
    if (cut < limit * 0.5) cut = limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export interface TelegramBotClient {
  /** Sends one or more pieces; stops at the first refusal and reports it. */
  sendMessage(
    chatId: number,
    text: string,
    options?: TelegramSendOptions
  ): Promise<TelegramSendOutcome>;
  /** Uploads one stored media file to the chat. */
  sendMedia(chatId: number, media: TelegramMediaUpload): Promise<TelegramSendOutcome>;
  /** Removes the inline keyboard from a message after its action resolves. */
  clearInlineKeyboard(chatId: number, messageId: number): Promise<void>;
  /** Downloads a file Telegram holds (an inbound voice note or photo). */
  downloadFile(fileId: string): Promise<{ bytes: Uint8Array; filePath: string } | null>;
}

export interface TelegramBotClientDeps {
  token?: string;
  fetch?: typeof fetch;
  apiBase?: string;
}

/**
 * The Bot API adapter for the member bot (ADR 0301). No token means no send:
 * the outbox keeps the row pending rather than marking it failed, so the
 * message goes out once the deployment is configured.
 */
export function createTelegramMemberBotClient(deps: TelegramBotClientDeps = {}): TelegramBotClient {
  const token = deps.token?.trim();
  const base = (deps.apiBase ?? 'https://api.telegram.org').replace(/\/+$/, '');
  const doFetch = deps.fetch ?? fetch;

  const call = async (method: string, payload: Record<string, unknown>) => {
    const response = await doFetch(`${base}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return response;
  };

  return {
    async sendMessage(chatId, text, options) {
      if (!token) return { result: 'retry' };
      const parts = splitTelegramText(text);
      if (parts.length === 0) return { result: 'ok' };

      let messageId: number | undefined;
      for (const [index, part] of parts.entries()) {
        let response: Response;
        try {
          response = await call('sendMessage', {
            chat_id: chatId,
            text: part,
            link_preview_options: { is_disabled: true },
            ...(options?.replyMarkup && index === parts.length - 1
              ? { reply_markup: options.replyMarkup }
              : {}),
          });
        } catch {
          return { result: 'retry' };
        }
        if (!response.ok) {
          if (response.status === 429 || response.status >= 500) return { result: 'retry' };
          return { result: 'failed' };
        }
        const body = (await response.json().catch(() => null)) as {
          result?: { message_id?: number };
        } | null;
        const id = body?.result?.message_id;
        if (typeof id === 'number') messageId = id;
      }
      return { result: 'ok', ...(messageId !== undefined ? { messageId } : {}) };
    },

    async sendMedia(chatId, media) {
      if (!token) return { result: 'retry' };
      const { method, field } = telegramUploadTarget(media);
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append(
        field,
        new Blob([media.bytes as unknown as BlobPart], { type: media.mimeType }),
        media.fileName
      );
      let response: Response;
      try {
        response = await doFetch(`${base}/bot${token}/${method}`, { method: 'POST', body: form });
      } catch {
        return { result: 'retry' };
      }
      if (!response.ok) {
        if (response.status === 429 || response.status >= 500) return { result: 'retry' };
        return { result: 'failed' };
      }
      const body = (await response.json().catch(() => null)) as {
        result?: { message_id?: number };
      } | null;
      const id = body?.result?.message_id;
      return { result: 'ok', ...(typeof id === 'number' ? { messageId: id } : {}) };
    },

    async clearInlineKeyboard(chatId, messageId) {
      if (!token) return;
      await call('editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: [] },
      }).catch(() => undefined);
    },

    async downloadFile(fileId) {
      if (!token) return null;
      try {
        const info = await doFetch(
          `${base}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
        );
        if (!info.ok) return null;
        const body = (await info.json().catch(() => null)) as {
          ok?: boolean;
          result?: { file_path?: string };
        } | null;
        const filePath = body?.result?.file_path;
        if (!filePath) return null;
        const file = await doFetch(`${base}/file/bot${token}/${filePath}`);
        if (!file.ok) return null;
        return { bytes: new Uint8Array(await file.arrayBuffer()), filePath };
      } catch {
        return null;
      }
    },
  };
}
