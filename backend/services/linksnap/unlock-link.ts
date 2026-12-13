import type { ShortLinkRepository } from '@/backend/repositories/linksnap/short-link-repository';
import type { AnalyticsRepository } from '@/backend/repositories/linksnap/analytics-repository';
import { LINKSNAP_UNLOCK_SERVER_COPY } from '@/backend/services/linksnap/linksnap-unlock-copy';
import {
  fireAndForget,
  ShortLinkRedirectError,
  type DeferredWork,
  type LinkClickedNotifier,
} from '@/backend/services/linksnap/redirect-url';
import { verifyPassword } from '@/backend/shared/password-hash';
import { AppError } from '@/backend/shared/errors';
import { logger } from '@/backend/shared/logger';

export class UnlockLinkService {
  constructor(
    private shortLinkRepository: ShortLinkRepository,
    private analyticsRepository: AnalyticsRepository,
    private readonly notifyLinkClicked?: LinkClickedNotifier,
    private readonly defer: DeferredWork = fireAndForget
  ) {}

  /**
   * Verifies the password of a protected short link. On success it records the
   * click (the request that actually reaches the destination) and returns the
   * original URL so the caller can redirect.
   *
   * The usability rules mirror `RedirectUrlService`: a blocked or expired link
   * refuses before the password is verified, so knowing the password cannot
   * reach a destination the redirect path would have refused (#569). The copy is
   * the one the redirect page shows (`RedirectErrorBanner`), because the unlock
   * form renders the API's error message verbatim.
   */
  async execute(
    code: string,
    password: string,
    metadata: { referrer: string | null; userAgent: string | null; ipCountry: string | null }
  ): Promise<string> {
    const link = await this.shortLinkRepository.findByCode(code);
    if (!link || link.deletedAt) {
      throw new ShortLinkRedirectError('Short link not found.', 'not-found');
    }
    if (link.isBlocked) {
      throw new AppError(
        `الرمز المختصر /${code} تم إلغاء تنشيطه بسبب انتهاك إرشادات المجتمع.`,
        403
      );
    }
    if (link.expiresAt && link.expiresAt.getTime() < Date.now()) {
      throw new AppError(`انتهت صلاحية الرمز المختصر /${code}.`, 410);
    }
    if (!link.passwordHash) {
      throw new AppError(LINKSNAP_UNLOCK_SERVER_COPY.notProtected, 400);
    }
    if (!verifyPassword(password, link.passwordHash)) {
      throw new AppError(LINKSNAP_UNLOCK_SERVER_COPY.wrongPassword, 401);
    }

    // The click write and the owner notification are off the unlock path;
    // `defer` keeps the instance alive for them (`after()` on the route) or
    // falls back to fire-and-forget in tests. Without it, Fluid compute can cut
    // the write when the response is sent and the click goes missing.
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
