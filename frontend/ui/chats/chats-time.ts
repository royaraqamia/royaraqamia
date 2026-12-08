import { formatHijriDate, timeAgoParts } from '@/frontend/shared/format';
import { CHATS_LIST_COPY } from './chats-panel-copy';

/**
 * What a past instant is, in the chats surface's words (#819).
 *
 * The sentences are the list's own (`chats-list.json`), which is why they are not
 * `calculateTimeAgo`'s: the tab and the thread are one surface, and a row and its
 * thread that word "three days ago" differently would be two clients in one app.
 * The thresholds stay the shared formatter's (`timeAgoParts`), and the date a
 * month out is the Hijri day the site prints.
 *
 * Kept out of `chats-panel.tsx` on purpose: the assistant panel's message list
 * renders the same sentence, and importing it from the list module pulled the
 * whole list screen (store, presence, rows) into the panel's chunk on every
 * route the launcher warms.
 */
export function chatTimeAgo(iso: string): string {
  const parts = timeAgoParts(iso);
  switch (parts.unit) {
    case 'now':
      return CHATS_LIST_COPY.agoNow;
    case 'minutes':
      return CHATS_LIST_COPY.agoMinutes.replace('{count}', String(parts.count));
    case 'hours':
      return CHATS_LIST_COPY.agoHours.replace('{count}', String(parts.count));
    case 'days':
      return CHATS_LIST_COPY.agoDays.replace('{count}', String(parts.count));
    case 'weeks':
      return CHATS_LIST_COPY.agoWeeks.replace('{count}', String(parts.count));
    case 'date':
      return formatHijriDate(iso);
  }
}
