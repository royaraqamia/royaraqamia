import { z } from 'zod';

import { DATE_CALENDARS, type DateCalendar } from '@/shared/date-calendar';

/**
 * The one calendar a member reads on every surface, web and app.
 *
 * The value is a choice, not a formatter: `hijri` is Umm al-Qura and
 * `gregorian` is the Gregorian calendar, both with Latin digits and Arabic
 * month names. A guest and a brand-new account read `hijri`, which is what
 * the product showed before the switch existed.
 *
 * The values live in `shared/date-calendar.ts` so a client that only needs the
 * type or the default does not pull this validator into its bundle.
 */
export const DateCalendarSchema = z.enum(DATE_CALENDARS);

export type { DateCalendar };
export { DATE_CALENDARS, DEFAULT_DATE_CALENDAR } from '@/shared/date-calendar';

export const DateCalendarPatchSchema = z.object({
  dateCalendar: DateCalendarSchema,
});

export type DateCalendarPatch = z.infer<typeof DateCalendarPatchSchema>;

/** The answer `PATCH /api/account/date-calendar` gives both clients. */
export const DateCalendarPatchResponseSchema = z.object({
  success: z.boolean(),
  dateCalendar: DateCalendarSchema.optional(),
  error: z.string().optional(),
});

export type DateCalendarPatchResponse = z.infer<typeof DateCalendarPatchResponseSchema>;
