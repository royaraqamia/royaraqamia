import {
  getTelegramLink,
  startTelegramLink,
  unlinkTelegram,
  updateTelegramDelivery,
} from '@/backend/controllers/account-telegram';
import { defineRoute } from '@/backend/transport/route';

/** `GET /api/account/telegram-link`: the member's Telegram link state. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => getTelegramLink(identity) }
);

/** `POST /api/account/telegram-link`: a fresh one-time deep link to the bot. */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => startTelegramLink(identity, request.headers),
  }
);

/** `DELETE /api/account/telegram-link`: unlink the member's Telegram chat now. */
export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => unlinkTelegram(identity, request.headers),
  }
);

/** `PATCH /api/account/telegram-link`: toggle reminder/scheduled delivery to Telegram. */
export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      updateTelegramDelivery(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
