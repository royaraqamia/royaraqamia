import { z } from 'zod';

/**
 * The one calendar a member reads on every surface, web and app.
 *
 * The value is a choice, not a formatter: `hijri` is Umm al-Qura and
 * `gregorian` is the Gregorian calendar, both with Latin digits and Arabic
 * month names. A guest and a brand-new account read `hijri`, which is what
 * the product showed before the switch existed.
 */
export const DateCalendarSchema = z.enum(['hijri', 'gregorian']);

export type DateCalendar = z.infer<typeof DateCalendarSchema>;

export const DEFAULT_DATE_CALENDAR: DateCalendar = 'hijri';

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
