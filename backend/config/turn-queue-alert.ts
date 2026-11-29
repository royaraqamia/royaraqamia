import * as Sentry from '@sentry/nextjs';

import { checkRateLimit } from '@/backend/config/rate-limiter';
import { createNotificationFanout, type NotificationFanout } from '@/backend/config/notifications';
import { logger } from '@/backend/shared/logger';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TurnCeilingAlertInput {
  used: number;
  limit: number;
  resetsAt: string;
}

export type TurnCeilingAlerter = (input: TurnCeilingAlertInput) => void;

/**
 * The project ceiling's 80% warning (#2007). One operator alert and one warning
 * per day: the ceiling is a circuit breaker, so a busy day must not turn into a
 * notification storm. Logging and the alert are fail-open — neither may refuse
 * a turn that has already been accepted.
 */
export function createTurnCeilingAlerter(
  fanOut: NotificationFanout = createNotificationFanout(),
  options: {
    checkRateLimit?: typeof checkRateLimit;
    capture?: (message: string) => void;
  } = {}
): TurnCeilingAlerter {
  const check = options.checkRateLimit ?? checkRateLimit;
  const capture = options.capture ?? ((message: string) => Sentry.captureMessage(message));

  return ({ used, limit, resetsAt }) => {
    void (async () => {
      try {
        const day = resetsAt.slice(0, 10);
        const allowed = await check(`turn-ceiling:${day}`, 1, DAY_MS, { failClosed: false });
        if (!allowed) return;

        const message = `Assistant turn ceiling at ${used}/${limit} (80% warning)`;
        logger.warn(message, { used, limit, resetsAt });
        capture(message);
        await fanOut({
          type: 'system_announcement',
          title: 'تنبيه: سقف أدوار المساعد',
          body: `استُخدمت ${used} من ${limit} دوراً اليوم. راجع التكلفة قبل رفع السقف.`,
          metadata: { used, limit, resetsAt },
        });
      } catch (error) {
        logger.warn('Assistant turn ceiling alert could not be sent', { error: String(error) });
      }
    })();
  };
}
