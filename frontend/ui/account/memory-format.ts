import type {
  AgentMemoryFact,
  AgentMemoryKind,
  AgentMemoryScope,
} from '@/shared/contracts/agent-memory';
import type { DateCalendar } from '@/shared/contracts/date-calendar';
import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { DAMASCUS_TIME_ZONE } from '@/shared/time';
import { dateDisplayLocale, dateDisplayOptions } from '@/shared/date-display';

/**
 * How the memory page reads a fact's date (#1428, #1545).
 *
 * The member's language, their active calendar and Latin digits, in the same
 * Damascus day the recall citation names: the page and the citation can never
 * disagree about which day a fact was written. Kept beside the view rather
 * than imported from the backend: a domain module that carries the write
 * path's refusals has no business in a client bundle.
 */
const MEMORY_DATE = new Map<DateCalendar, Intl.DateTimeFormat>();

function memoryFormatter(calendar: DateCalendar): Intl.DateTimeFormat {
  const cached = MEMORY_DATE.get(calendar);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(dateDisplayLocale(calendar), {
    ...dateDisplayOptions(calendar, { day: 'numeric', month: 'long', year: undefined }),
    timeZone: DAMASCUS_TIME_ZONE,
  });
  MEMORY_DATE.set(calendar, formatter);
  return formatter;
}

export function memoryDate(value: string): string {
  const at = Date.parse(value);
  return Number.isFinite(at) ? memoryFormatter(activeDateCalendar()).format(at) : '';
}

/** The facts of one scope, newest first, as the page draws them. */
export function factsOfScope(
  facts: readonly AgentMemoryFact[],
  scope: AgentMemoryScope
): AgentMemoryFact[] {
  return facts.filter((fact) => fact.scope === scope);
}

/** The kinds that get a badge: a plain fact is the default and needs none. */
export function kindNeedsBadge(kind: AgentMemoryKind): boolean {
  return kind !== 'fact';
}
