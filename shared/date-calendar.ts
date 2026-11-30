/**
 * The calendar values, without a schema.
 *
 * A client that only needs the default or the type must not import the Zod
 * contract: one value import from a schema module pulls the whole validator
 * into every route's browser bundle. The schema lives next door in
 * `shared/contracts/date-calendar.ts`, which builds on these constants.
 */
export const DATE_CALENDARS = ['hijri', 'gregorian'] as const;

export type DateCalendar = (typeof DATE_CALENDARS)[number];

export const DEFAULT_DATE_CALENDAR: DateCalendar = 'hijri';
