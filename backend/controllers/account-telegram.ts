import { createTelegramLinkService } from '@/backend/config/telegram';
import { TelegramLinkError } from '@/backend/services/telegram/telegram-link-service';
import { TELEGRAM_LINK_SERVER_COPY } from '@/backend/services/telegram/telegram-link-copy';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';

/**
 * The account's member Telegram link (ADR 0301). The row reads the server-side
 * link state, starts a one-time deep link, and unlinks immediately; no other
 * route or client writes these rows.
 */
export async function getTelegramLink(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const status = await createTelegramLinkService().status(identity.userId);
      return jsonResult(200, { success: true, status }, { headers: NO_STORE });
    },
    {
      mapError: () =>
        jsonResult(
          500,
          { success: false, error: TELEGRAM_LINK_SERVER_COPY.telegramLoadError },
          {
            headers: NO_STORE,
          }
        ),
    }
  );
}

export async function startTelegramLink(
  identity: SessionIdentity,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) return forbidden({ code: 'cross_origin' });
      try {
        const status = await createTelegramLinkService().start(identity.userId);
        return jsonResult(200, { success: true, status }, { headers: NO_STORE });
      } catch (error) {
        if (error instanceof TelegramLinkError) {
          return jsonResult(
            error.status,
            { success: false, error: error.message, code: error.code },
            { headers: NO_STORE }
          );
        }
        throw error;
      }
    },
    {
      mapError: () =>
        jsonResult(
          500,
          { success: false, error: TELEGRAM_LINK_SERVER_COPY.telegramError },
          {
            headers: NO_STORE,
          }
        ),
    }
  );
}

export async function unlinkTelegram(
  identity: SessionIdentity,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) return forbidden({ code: 'cross_origin' });
      const status = await createTelegramLinkService().unlink(identity.userId);
      return jsonResult(200, { success: true, status }, { headers: NO_STORE });
    },
    {
      mapError: () =>
        jsonResult(
          500,
          { success: false, error: TELEGRAM_LINK_SERVER_COPY.telegramError },
          {
            headers: NO_STORE,
          }
        ),
    }
  );
}
