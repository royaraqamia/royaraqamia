'use client';

import { useSyncExternalStore } from 'react';

import { activeDateCalendar, subscribeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { DEFAULT_DATE_CALENDAR } from '@/shared/contracts/date-calendar';

/**
 * The member's calendar as a reactive value, for the few always-mounted dates
 * (the footer year, the home page's today line) that must repaint the moment
 * the switch changes rather than on the next navigation.
 */
export function useDateCalendar() {
  return useSyncExternalStore(
    subscribeDateCalendar,
    activeDateCalendar,
    () => DEFAULT_DATE_CALENDAR
  );
}
