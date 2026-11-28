/**
 * Calendar days the app counts in. A day flips at Damascus midnight, never at
 * UTC midnight: the reminder selection (`habit_damascus_day_start`), the plan
 * allowances and the push dedupe key all frame "today" the same way (ADR-0093).
 */

/** The zone every day the product counts - a stored date, an allowance, a key - is framed in. */
export const DAMASCUS_TIME_ZONE = 'Asia/Damascus';

const DAY_FORMATS = new Map<string, Intl.DateTimeFormat>();

function dayFormat(timeZone: string): Intl.DateTimeFormat {
  let formatter = DAY_FORMATS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    DAY_FORMATS.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * The calendar day an instant falls in inside `timeZone`, as `YYYY-MM-DD`.
 *
 * This is the *other* clock: a scheduled task or a reminder runs on the member's
 * own zone (ADR-0184 decision 10), while every meter in the product keeps the
 * Damascus day. They are separate calls on purpose, so neither can quietly
 * become the other. The caller passes a zone it has already validated
 * (`isSupportedTimeZone` in `shared/contracts/agent-tasks.ts`).
 */
export function dateKeyIn(instant: Date, timeZone: string): string {
  return dayFormat(timeZone).format(instant);
}

/** The Damascus calendar day a timestamp falls in, as `YYYY-MM-DD`. */
export function damascusDateKey(now: Date = new Date()): string {
  return dateKeyIn(now, DAMASCUS_TIME_ZONE);
}
