import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/date-calendar';

/**
 * The calendar the browser is currently reading, as one client-side value.
 *
 * The account owns the choice; the session provider writes it here as soon as
 * `/api/me` answers, and every display formatter reads it at render time. That
 * is what makes a switch in one corner of the app change a date in every
 * other corner without threading a prop through dozens of call sites.
 *
 * Server code never writes this: a module is shared by all requests, so a
 * loader or a generated email passes the member's calendar explicitly. The
 * value here is the shipped default until the session answers, which is also
 * what a guest sees.
 */
let active: DateCalendar = DEFAULT_DATE_CALENDAR;

export function activeDateCalendar(): DateCalendar {
  return active;
}

/**
 * Set by the session provider. A component that must repaint the moment the
 * choice changes reads `useSession().dateCalendar`, which is the same value in
 * React's own subscription; this module is for the formatters those components
 * call.
 */
export function setActiveDateCalendar(value: DateCalendar): void {
  active = value;
}
