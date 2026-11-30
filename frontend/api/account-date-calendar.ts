import { request } from '@/frontend/transport/http';
import type { DateCalendar, DateCalendarPatchResponse } from '@/shared/contracts/date-calendar';

/** Persist the account's calendar choice; the session provider publishes it. */
export function setDateCalendar(dateCalendar: DateCalendar): Promise<DateCalendarPatchResponse> {
  return request<DateCalendarPatchResponse>('/api/account/date-calendar', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dateCalendar }),
    cache: 'no-store',
  });
}
