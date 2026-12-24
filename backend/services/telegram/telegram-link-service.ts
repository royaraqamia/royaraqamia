import { createHash, randomBytes } from 'node:crypto';

import type {
  TelegramRepository,
  RedeemResult,
} from '@/backend/repositories/telegram/telegram-repository';
import { TELEGRAM_LINK_SERVER_COPY } from '@/backend/services/telegram/telegram-link-copy';
import type { TelegramLinkStatus } from '@/shared/contracts/telegram-link';

/** How long a deep link stays valid before the member regenerates it. */
export const TELEGRAM_LINK_TTL_MINUTES = 15;

export class TelegramLinkError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'TelegramLinkError';
  }
}

export function hashTelegramCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

function newCode(): string {
  // 24 random bytes in base64url: 32 characters of A-Z a-z 0-9 - _, valid as a
  // Telegram `?start=` payload and long enough that guessing is hopeless.
  return randomBytes(24).toString('base64url');
}

export interface TelegramLinkDeps {
  repo: Pick<
    TelegramRepository,
    | 'findLinkByUser'
    | 'pendingCodeExpiry'
    | 'replaceCode'
    | 'redeemCode'
    | 'setDeliverReminders'
    | 'deleteLink'
  >;
  /** The product bot's username (without `@`); absent disables linking. */
  botUsername?: string;
  now?(): Date;
  createCode?(): string;
}

/**
 * The account page's half of the link (ADR 0301): state comes from the server
 * rows only, a deep link is single-use and expires, and unlink deletes the row
 * so nothing Telegram sends can be attributed to the member afterwards.
 */
export class TelegramLinkService {
  constructor(private readonly deps: TelegramLinkDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  async status(userId: string): Promise<TelegramLinkStatus> {
    const link = await this.deps.repo.findLinkByUser(userId);
    if (link) {
      return {
        state: 'linked',
        username: link.username,
        linkedAt: link.linkedAt,
        deliverReminders: link.deliverReminders,
      };
    }
    const expiry = await this.deps.repo.pendingCodeExpiry(userId, this.now().toISOString());
    return expiry ? { state: 'pending', expiresAt: expiry } : { state: 'off' };
  }

  async start(userId: string): Promise<TelegramLinkStatus> {
    const username = this.deps.botUsername?.trim().replace(/^@/, '');
    if (!username) {
      throw new TelegramLinkError(
        503,
        'not_configured',
        TELEGRAM_LINK_SERVER_COPY.telegramNotConfigured
      );
    }

    const current = await this.status(userId);
    if (current.state === 'linked') return current;

    const code = (this.deps.createCode ?? newCode)();
    const expiresAt = new Date(
      this.now().getTime() + TELEGRAM_LINK_TTL_MINUTES * 60_000
    ).toISOString();
    await this.deps.repo.replaceCode(userId, hashTelegramCode(code), expiresAt);

    return {
      state: 'pending',
      expiresAt,
      deepLink: `https://t.me/${username}?start=${code}`,
    };
  }

  async unlink(userId: string): Promise<TelegramLinkStatus> {
    await this.deps.repo.deleteLink(userId);
    return { state: 'off' };
  }

  /** Turns reminder and scheduled-result delivery on or off for a linked chat. */
  async setDelivery(userId: string, deliverReminders: boolean): Promise<TelegramLinkStatus> {
    const updated = await this.deps.repo.setDeliverReminders(userId, deliverReminders);
    if (!updated) {
      throw new TelegramLinkError(409, 'not_linked', TELEGRAM_LINK_SERVER_COPY.notLinked);
    }
    return this.status(userId);
  }

  async redeem(
    code: string,
    identity: { telegramUserId: number; chatId: number; username: string | null }
  ): Promise<RedeemResult> {
    return this.deps.repo.redeemCode({
      codeHash: hashTelegramCode(code),
      telegramUserId: identity.telegramUserId,
      chatId: identity.chatId,
      username: identity.username,
      nowIso: this.now().toISOString(),
    });
  }
}
