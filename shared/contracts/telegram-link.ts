import { z } from 'zod';

/** The one delivery preference a linked member can change from the row. */
export const TelegramLinkPreferenceSchema = z.strictObject({
  deliverReminders: z.boolean(),
});

/**
 * The member Telegram link as the account route and the account row read it
 * (ADR 0301). A link is a server-side row, never a client preference: `off` is
 * no row, `pending` is an unexpired one-time code waiting for `/start`, and
 * `linked` is the confirmed one-to-one row.
 */
export type TelegramLinkState = 'off' | 'pending' | 'linked';

export interface TelegramLinkStatus {
  state: TelegramLinkState;
  /** Present while `pending`: when the current code stops being accepted. */
  expiresAt?: string;
  /** Present while `linked`: the Telegram handle, when Telegram sent one. */
  username?: string | null;
  /** Present while `linked`: when the link was confirmed. */
  linkedAt?: string;
  /** Present while `linked`: whether reminders and scheduled results go here too. */
  deliverReminders?: boolean;
  /** Present on the POST that started linking: the bot's one-time deep link. */
  deepLink?: string;
}
