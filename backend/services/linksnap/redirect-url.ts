import type { ShortLinkRepository } from '@/backend/repositories/linksnap/short-link-repository';
import type { AnalyticsRepository } from '@/backend/repositories/linksnap/analytics-repository';
import { ShortLink } from '@/shared/contracts/linksnap';
import { logger } from '@/backend/shared/logger';
import { fireAndForget, type DeferredWork } from '@/backend/shared/deferred-work';

/**
 * Every first path segment Next serves from a static directory in `app/`. A
 * static route wins over the dynamic `app/[code]` redirect, so a short code
 * equal to one of these is shadowed by the page and never resolves.
 *
 * A new top-level route is one edit here; `redirect.test.ts` walks `app/` and
 * fails while a static segment is missing, so it cannot be forgotten.
 */
export const APP_ROUTE_SEGMENTS: readonly string[] = [
  'account',
  'admin',
  'android-download',
  'api',
  'app-info',
  'assistant',
  'athkar',
  'auth',
  'calculator',
  'cards',
  'chats',
  'coding',
  'community',
  'consultation',
  'habitflow',
  'hire',
  'linksnap',
  'llms.txt',
  'mcp',
  'migrate',
  'news',
  'notes',
  'notifications',
  'pricing',
  'privacy',
  'quran',
  'rates',
  'request-project',
  'scan',
  'security',
  'spendtrack',
  'terms',
  'training',
  'u',
  'verify',
];

export function isReservedShortCode(code: string): boolean {
  return (
    code.startsWith('_') ||
    code.includes('.') ||
    APP_ROUTE_SEGMENTS.includes(code) ||
    code === 'favicon.ico' ||
    code === 'unlock'
  );
}

/**
 * Every code that can exist is either generated from the alphanumeric alphabet
 * (`CodeGenerator`) or a custom code sanitized to `[a-zA-Z0-9_-]` at creation.
 * Anything outside that alphabet cannot resolve, so it is rejected before the
 * database lookup. Without this, scanner traffic (`/wp-admin`, `/env`, random
 * words) buys a Supabase round-trip and then a 302 into a full `/linksnap`
 * render — both function CPU from requests no user ever made.
 */
const SHORT_CODE_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Executes work after the response without awaiting it on the request path.
 * Re-exported from `shared` so the link's callers keep their import, and the
 * chat turn can name the same seam without importing this product (ADR-0182).
 */
export { fireAndForget, type DeferredWork } from '@/backend/shared/deferred-work';

export class ShortLinkRedirectError extends Error {
  constructor(
    message: string,
    public readonly kind:
      'not-found' | 'invalid' | 'blocked' | 'reserved' | 'expired' | 'password-protected'
  ) {
    super(message);
    this.name = 'ShortLinkRedirectError';
  }
}

export interface LinkClickedNotifier {
  (input: { userId: string; code: string; originalUrl: string }): Promise<void>;
}

export class RedirectUrlService {
  constructor(
    private shortLinkRepository: ShortLinkRepository,
    private analyticsRepository: AnalyticsRepository,
    private readonly notifyLinkClicked?: LinkClickedNotifier,
    private readonly defer: DeferredWork = fireAndForget
  ) {}

  async execute(
    code: string,
    metadata: {
      referrer: string | null;
      userAgent: string | null;
      ipCountry: string | null;
    }
  ): Promise<string> {
    if (isReservedShortCode(code)) {
      throw new ShortLinkRedirectError('Short link not found.', 'reserved');
    }

    if (!SHORT_CODE_PATTERN.test(code)) {
      throw new ShortLinkRedirectError('Short link not found.', 'invalid');
    }

    const link: ShortLink | null = await this.shortLinkRepository.findByCode(code);

    if (!link) {
      throw new ShortLinkRedirectError('Short link not found.', 'not-found');
    }

    // A tombstoned link is deleted; its code must stop resolving (ADR-0029).
    if (link.deletedAt) {
      throw new ShortLinkRedirectError('Short link not found.', 'not-found');
    }

    if (link.isBlocked) {
      throw new ShortLinkRedirectError(
        'This link has been deactivated due to terms of service violations.',
        'blocked'
      );
    }

    if (link.expiresAt && link.expiresAt.getTime() < Date.now()) {
      throw new ShortLinkRedirectError('This short link has expired.', 'expired');
    }

    if (link.passwordHash) {
      throw new ShortLinkRedirectError(
        'This short link is password protected.',
        'password-protected'
      );
    }

    // Click analytics are off the redirect's critical path; `defer` keeps the
    // instance alive for the write (`after()` on the route) or falls back to
    // fire-and-forget in tests.
    this.defer(
      this.analyticsRepository
        .recordClick({
          linkCode: code,
          referrer: metadata.referrer,
          userAgent: metadata.userAgent,
          ipCountry: metadata.ipCountry,
        })
        .catch((err) => {
          logger.error(`Failed to log analytics click for code [${code}]`, { error: String(err) });
        })
    );

    // Fire-and-forget notifying the link owner about the click (if they are
    // signed in). Cooldown/spam control is the caller's responsibility.
    if (link.userId && this.notifyLinkClicked) {
      this.defer(
        this.notifyLinkClicked({
          userId: link.userId,
          code,
          originalUrl: link.originalUrl,
        }).catch((err) => {
          logger.error(`Failed to notify link owner for code [${code}]`, { error: String(err) });
        })
      );
    }

    return link.originalUrl;
  }
}
