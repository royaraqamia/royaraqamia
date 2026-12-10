import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { createSpendtrackRepository } from '@/backend/repositories/spendtrack';

// The container is the one place that names the implementation, so a caller that
// needs the repository itself (the assistant's tools, the MCP data plane) asks
// here rather than importing `backend/repositories` across a service boundary
// (`layers/no-cross-layer-import`).
export { createSpendtrackRepository };

import {
  SpendtrackService,
  type ExpenseAlert,
} from '@/backend/services/spendtrack/spendtrack-service';
import { checkRateLimit } from '@/backend/config/rate-limiter';
import { createAdminNotificationProducer } from '@/backend/config/notifications';
import { logger } from '@/backend/shared/logger';

export function createSpendtrackService(supabase: SupabaseClient<Database>): SpendtrackService {
  return new SpendtrackService(createSpendtrackRepository(supabase), createExpenseAlertNotifier());
}

const EXPENSE_ALERT_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

/**
 * Delivery only: the service decides which alerts a member owes, and this sends
 * each one at most once per window. It keeps no SQL — the seam that answers
 * "have they gone over" is `SpendtrackService.evaluateBudgetAlerts` (#2332).
 * Fail-open and never blocks expense creation.
 */
export function createExpenseAlertNotifier(): (alerts: ExpenseAlert[]) => void {
  const notify = createAdminNotificationProducer();
  return (alerts) => {
    void (async () => {
      try {
        for (const alert of alerts) {
          const allowed = await checkRateLimit(alert.key, 1, EXPENSE_ALERT_WINDOW_MS, {
            failClosed: false,
          });
          if (!allowed) continue;
          await notify({
            user_id: alert.userId,
            type: 'expense_alert',
            title: alert.title,
            body: alert.body,
            metadata: alert.metadata,
          });
        }
      } catch (err) {
        logger.error('Failed to send expense alert', { error: String(err) });
      }
    })();
  };
}
