'use client';

import { useEffect, useState } from 'react';

import { formatCalendarDate } from '@/shared/date-display';
import { useDateCalendar } from '@/frontend/shared/use-date-calendar';

/**
 * The footer's copyright year, painted in the member's calendar.
 *
 * The site's documents are cached ([ADR-0176](../adr/0176-a-document-that-sets-a-cookie-is-a-document-no-one-can-cache.md)),
 * so this cannot be a server-rendered date: it would freeze the footer on the
 * calendar of whichever visitor built the page. The line reserves no extra
 * height because the year replaces an already-present number.
 */
export function CalendarYear() {
  const calendar = useDateCalendar();
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    setLabel(
      formatCalendarDate(new Date(), calendar, {
        year: 'numeric',
        month: undefined,
        day: undefined,
      })
    );
  }, [calendar]);

  return <>{label}</>;
}
