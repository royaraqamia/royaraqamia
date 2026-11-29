/**
 * The words a reminder speaks, shared by the server's confirming line and the
 * card that draws the proposal (#1445).
 *
 * Kept apart from `shared/contracts/agent-tasks.ts` on purpose: that module
 * builds the engine's canonical time-zone list when it loads, and the card is
 * part of the browser bundle. Nothing here needs `Intl` or a schema.
 */

/** `18:00` as the member reads it: `6:00 م`. ASCII digits, always. */
export function formatMemberClock(clock: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!match) return clock;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = hour < 12 ? 'ص' : 'م';
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  return `${shown}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/** `1 ساعة`, `ساعتين`, `3 ساعات`, `11 ساعة`; the dual is a word, not a number. */
function arabicCount(
  count: number,
  one: string,
  two: string,
  plural: string,
  many: string
): string {
  if (count === 1) return one;
  if (count === 2) return two;
  return count >= 3 && count <= 10 ? `${count} ${plural}` : `${count} ${many}`;
}

/** A delay in the words a card uses: `بعد ساعتين`, `بعد 90 دقيقة`. */
export function formatReminderDelay(minutes: number): string {
  const total = Math.max(0, Math.trunc(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const parts: string[] = [];

  if (hours > 0) parts.push(arabicCount(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'));
  if (rest > 0) parts.push(arabicCount(rest, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'));
  return parts.length > 0 ? parts.join(' و') : 'دقيقة';
}

/** `''` today, `غداً ` tomorrow, then `بعد 3 أيام `. */
export function formatReminderDay(dayOffset: number): string {
  if (!Number.isInteger(dayOffset) || dayOffset <= 0) return '';
  if (dayOffset === 1) return 'غداً ';
  if (dayOffset === 2) return 'بعد يومين ';
  if (dayOffset <= 10) return `بعد ${dayOffset} أيام `;
  return `بعد ${dayOffset} يوماً `;
}
