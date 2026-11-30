import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/contracts/date-calendar';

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
const listeners = new Set<() => void>();

export function activeDateCalendar(): DateCalendar {
  return active;
}

/** For `useSyncExternalStore`: a change repaints every surface that shows a date. */
export function subscribeDateCalendar(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setActiveDateCalendar(value: DateCalendar): void {
  if (active === value) return;
  active = value;
  for (const listener of listeners) listener();
}
