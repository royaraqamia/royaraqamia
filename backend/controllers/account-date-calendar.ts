import { createDateCalendarService } from '@/backend/config/users';
import { ACCOUNT_ROWS_SERVER_COPY } from '@/backend/services/users/account-rows-copy';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import { DateCalendarPatchSchema } from '@/shared/contracts/date-calendar';

/**
 * The one write the account's calendar switch makes.
 *
 * The read is part of `/api/me`: the web session and the app both resolve the
 * choice from that one route, so there is no second preference endpoint to
 * fall out of step with the profile. A write is account data and answers
 * `no-store` like every other route under `/api/account`.
 */
const INVALID_REQUEST = 'الطلب غير مكتمل.';
const FAILED = ACCOUNT_ROWS_SERVER_COPY.dateCalendarError;

export async function saveDateCalendar(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden({ code: 'cross_origin' });
      }

      const parsed = DateCalendarPatchSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: INVALID_REQUEST });
      }

      const dateCalendar = await createDateCalendarService(supabase).write(
        userId,
        parsed.data.dateCalendar
      );
      return jsonResult(200, { success: true, dateCalendar }, { headers: NO_STORE });
    },
    {
      mapError: () => jsonResult(500, { success: false, error: FAILED }),
    }
  );
}
