/** The longest body Telegram accepts in one message. */
export const TELEGRAM_MESSAGE_LIMIT = 4000;

export type TelegramSendResult = 'ok' | 'retry' | 'failed';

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
  sendMessage(chatId: number, text: string): Promise<TelegramSendResult>;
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

  return {
    async sendMessage(chatId, text) {
      if (!token) return 'retry';
      const parts = splitTelegramText(text);
      if (parts.length === 0) return 'ok';

      for (const part of parts) {
        let response: Response;
        try {
          response = await doFetch(`${base}/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: part,
              link_preview_options: { is_disabled: true },
            }),
          });
        } catch {
          return 'retry';
        }
        if (response.ok) continue;
        if (response.status === 429 || response.status >= 500) return 'retry';
        return 'failed';
      }
      return 'ok';
    },
  };
}
