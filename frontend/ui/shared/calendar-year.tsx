'use client';

import { useEffect, useState } from 'react';

import { useSession } from '@/frontend/state/session-provider';
import { formatCalendarDate } from '@/shared/date-display';

/**
 * The footer's copyright year, painted in the member's calendar.
 *
 * The site's documents are cached ([ADR-0176](../adr/0176-a-document-that-sets-a-cookie-is-a-document-no-one-can-cache.md)),
 * so this cannot be a server-rendered date: it would freeze the footer on the
 * calendar of whichever visitor built the page. It reads the session's value
 * directly, so the switch repaints it without a second subscription.
 */
export function CalendarYear() {
  const { dateCalendar } = useSession();
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    setLabel(
      formatCalendarDate(new Date(), dateCalendar, {
        year: 'numeric',
        month: undefined,
        day: undefined,
      })
    );
  }, [dateCalendar]);

  return <>{label}</>;
}
