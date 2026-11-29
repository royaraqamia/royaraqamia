import { z } from 'zod';

import { DAMASCUS_TIME_ZONE, dateKeyIn } from '@/shared/time';

/**
 * When a scheduled run happens, in whose clock, and how a task says so
 * (ADR-0184 decisions 1 and 10, #1443).
 *
 * Two clocks meet here and must not be confused:
 *
 * - **The member's clock** is where a task or a reminder's 06:00 is read. It is
 *   an IANA zone on `public.users.timezone`, snapshotted onto the task row when
 *   the task is created, so a later profile change cannot silently move a
 *   reminder. This module turns a schedule and a zone into the UTC instant the
 *   drain can compare with `next_run_at`.
 * - **The product's clock** is the Damascus day every meter, allowance and
 *   dedupe key resets on (ADR-0093, `damascusDateKey`). A task never changes it.
 *
 * A schedule is stored as text and is one of exactly two shapes:
 *
 * - a five-field cron expression: `minute hour day-of-month month day-of-week`
 *   (`0 6 * * *` is 06:00 every day in the task's zone); or
 * - one ISO-8601 instant that names `Z` or an offset
 *   (`2026-11-28T06:00:00+03:00`). A local date-time without an offset is not an
 *   instant and is refused rather than guessed.
 *
 * Names, `@daily`, seconds and six-field expressions are deliberately not
 * accepted: the product needs a daily or weekly wall-clock time, and a narrower
 * grammar is one fewer thing to disagree about.
 */

/** The zone a member has until they choose another. */
export const MEMBER_TIME_ZONE_DEFAULT = DAMASCUS_TIME_ZONE;

/**
 * The engine's canonical zone list. `Intl.supportedValuesOf('timeZone')` is the
 * list the ADR names; `UTC` is a valid zone the list omits, and is the one
 * deliberate exception. `Etc/*` aliases are not added: they are names for an
 * offset, and an offset is what the ADR refuses to guess from.
 */
const SUPPORTED_TIME_ZONES: ReadonlySet<string> | null = (() => {
  if (typeof Intl.supportedValuesOf !== 'function') return null;
  try {
    return new Set(Intl.supportedValuesOf('timeZone'));
  } catch {
    return null;
  }
})();

/**
 * Whether `timeZone` is an IANA name this engine can schedule in.
 *
 * The list is canonical, not every alias: `Europe/Kyiv` is refused while the
 * engine's list still names `Europe/Kiev`, because a zone is stored by the name
 * the scheduler will resolve. Engines without `supportedValuesOf` fall back to
 * asking `Intl.DateTimeFormat`, which is the same data in a wider shape.
 */
export function isSupportedTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  if (SUPPORTED_TIME_ZONES) {
    return timeZone === 'UTC' || SUPPORTED_TIME_ZONES.has(timeZone);
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The member's zone, as a profile save or a task creation may name it. */
export const MemberTimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isSupportedTimeZone, 'المنطقة الزمنية غير صالحة');

// ============================================================================
// The budget
// ============================================================================

/**
 * What one run may spend (ADR-0184 decision 6).
 *
 * Three numbers and no fourth: a token estimate, a count of tool calls and a
 * count of calls to an app we do not own. They are on the task row because the
 * per-run ceiling belongs to the task; the per-day and per-member ceilings are
 * sums over `agent_task_runs` and live with the runner.
 */
export const AgentTaskBudgetSchema = z.strictObject({
  tokens: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  remoteCalls: z.number().int().nonnegative(),
});

export type AgentTaskBudget = z.infer<typeof AgentTaskBudgetSchema>;

export const AGENT_TASK_KINDS = ['reminder', 'digest', 'task'] as const;
export type AgentTaskKind = (typeof AGENT_TASK_KINDS)[number];

// ============================================================================
// The schedule
// ============================================================================

export type AgentTaskSchedule =
  { kind: 'instant'; at: string } | { kind: 'cron'; expression: string };

const INSTANT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * An instant, or null. The calendar date is checked before the offset is
 * applied, so `2026-02-30T06:00:00Z` is refused instead of silently becoming
 * March 2nd. An offset is required: `2026-11-28T06:00:00` names no moment.
 */
function parseInstant(text: string): number | null {
  const match = INSTANT_PATTERN.exec(text);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText ?? '0');

  if (hour > 23 || minute > 59 || second > 59) return null;

  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return null;
  }

  const instant = Date.parse(text);
  return Number.isNaN(instant) ? null : instant;
}

interface CronExpression {
  minutes: readonly number[];
  hours: readonly number[];
  daysOfMonth: readonly number[];
  months: readonly number[];
  daysOfWeek: readonly number[];
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

function parseInteger(text: string): number | null {
  if (!/^\d{1,3}$/.test(text)) return null;
  return Number(text);
}

/** `*`, `a`, `a-b`, `* /n` and `a-b/n`, comma-separated. Digits only. */
function parseCronField(text: string, min: number, max: number): number[] | null {
  const values = new Set<number>();

  for (const part of text.split(',')) {
    const pieces = part.split('/');
    if (pieces.length > 2) return null;

    const rangeText = pieces[0] ?? '';
    const stepText = pieces[1];
    if (rangeText === '') return null;

    const step = stepText === undefined ? 1 : parseInteger(stepText);
    if (step === null || step < 1) return null;

    let start: number;
    let end: number;

    if (rangeText === '*') {
      start = min;
      end = max;
    } else {
      const bounds = rangeText.split('-');
      if (bounds.length > 2) return null;

      const first = parseInteger(bounds[0] ?? '');
      if (first === null || first < min || first > max) return null;
      start = first;

      if (bounds.length === 2) {
        const last = parseInteger(bounds[1] ?? '');
        if (last === null || last < min || last > max || last < start) return null;
        end = last;
      } else {
        // `5/15` means "from 5, every 15, to the field's end".
        end = stepText === undefined ? start : max;
      }
    }

    for (let value = start; value <= end; value += step) values.add(value);
  }

  return values.size === 0 ? null : [...values].sort((a, b) => a - b);
}

function parseCronExpression(text: string): CronExpression | null {
  const fields = text.split(/\s+/).filter(Boolean);
  if (fields.length !== 5) return null;

  const [minuteText, hourText, dayOfMonthText, monthText, dayOfWeekText] = fields;
  if (
    minuteText === undefined ||
    hourText === undefined ||
    dayOfMonthText === undefined ||
    monthText === undefined ||
    dayOfWeekText === undefined
  ) {
    return null;
  }

  const minutes = parseCronField(minuteText, 0, 59);
  const hours = parseCronField(hourText, 0, 23);
  const daysOfMonth = parseCronField(dayOfMonthText, 1, 31);
  const months = parseCronField(monthText, 1, 12);
  const rawDaysOfWeek = parseCronField(dayOfWeekText, 0, 7);

  if (!minutes || !hours || !daysOfMonth || !months || !rawDaysOfWeek) return null;

  // Cron allows 7 for Sunday alongside 0.
  const daysOfWeek = [...new Set(rawDaysOfWeek.map((day) => (day === 7 ? 0 : day)))].sort(
    (a, b) => a - b
  );

  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    dayOfMonthRestricted: dayOfMonthText.trim() !== '*',
    dayOfWeekRestricted: dayOfWeekText.trim() !== '*',
  };
}

/**
 * The schedule a stored string names, or null when it names neither shape.
 * The instant is normalised to UTC (`toISOString`), so two spellings of one
 * moment compare equal.
 */
export function parseAgentTaskSchedule(value: string): AgentTaskSchedule | null {
  const text = value.trim();
  if (!text) return null;

  const instant = parseInstant(text);
  if (instant !== null) return { kind: 'instant', at: new Date(instant).toISOString() };

  return parseCronExpression(text) ? { kind: 'cron', expression: text } : null;
}

/** A schedule a creation path may store. */
export const AgentTaskScheduleSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!parseAgentTaskSchedule(value)) {
      ctx.addIssue({ code: 'custom', message: 'الجدول غير صالح' });
    }
  });

// ============================================================================
// The member's clock
// ============================================================================

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const WALL_FORMATS = new Map<string, Intl.DateTimeFormat>();

function wallFormat(timeZone: string): Intl.DateTimeFormat {
  let formatter = WALL_FORMATS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    WALL_FORMATS.set(timeZone, formatter);
  }
  return formatter;
}

function wallClockAt(instant: number, timeZone: string): WallClock {
  const parts = wallFormat(timeZone).formatToParts(new Date(instant));
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((entry) => entry.type === type);
    return Number(part?.value ?? NaN);
  };

  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
  };
}

/** The zone's offset at an instant, as wall clock minus UTC in milliseconds. */
function offsetMsAt(instant: number, timeZone: string): number {
  const wall = wallClockAt(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  return asUtc - Math.floor(instant / 60_000) * 60_000;
}

/**
 * The UTC instant a wall-clock reading names in `timeZone`, or null when the
 * clock skips it (the hour a spring-forward removes). A fall-back hour reads the
 * same on two instants; either is the wall time the member named, and the
 * offset arithmetic picks one of them.
 */
function instantFromWallClock(wall: WallClock, timeZone: string): number | null {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  let instant = naive;

  // Two passes are enough for every zone with a single offset transition in the
  // window; the third settles a transition that lands between the guesses.
  for (let pass = 0; pass < 3; pass += 1) {
    const candidate = naive - offsetMsAt(instant, timeZone);
    if (candidate === instant) break;
    instant = candidate;
  }

  const actual = wallClockAt(instant, timeZone);
  if (
    actual.year !== wall.year ||
    actual.month !== wall.month ||
    actual.day !== wall.day ||
    actual.hour !== wall.hour ||
    actual.minute !== wall.minute
  ) {
    return null;
  }

  return instant;
}

interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

function addDays(date: CalendarDate, days: number): CalendarDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function weekdayOf(date: CalendarDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

function matchesDay(cron: CronExpression, date: CalendarDate): boolean {
  if (!cron.months.includes(date.month)) return false;

  const dayOfMonth = cron.daysOfMonth.includes(date.day);
  const dayOfWeek = cron.daysOfWeek.includes(weekdayOf(date));

  // Cron's own rule: when both day fields are restricted they are an OR, and a
  // `*` in one makes the other the whole condition.
  if (cron.dayOfMonthRestricted && cron.dayOfWeekRestricted) return dayOfMonth || dayOfWeek;
  return dayOfMonth && dayOfWeek;
}

/**
 * Enough days to reach the next 29 February from anywhere in an eight-year
 * window, including the years a century rule skips.
 */
const CRON_HORIZON_DAYS = 366 * 8;

function nextCronOccurrence(cron: CronExpression, timeZone: string, after: Date): Date | null {
  // A run is due strictly after the moment we ask. The drain compares minutes,
  // so the search starts at the next whole minute.
  const start = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const startWall = wallClockAt(start, timeZone);

  for (let offset = 0; offset <= CRON_HORIZON_DAYS; offset += 1) {
    const date = addDays(startWall, offset);
    if (!matchesDay(cron, date)) continue;

    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        // On the first day, do not revisit a wall time before the minute the
        // search starts. Later days start at their midnight by construction.
        if (
          offset === 0 &&
          (hour < startWall.hour || (hour === startWall.hour && minute < startWall.minute))
        ) {
          continue;
        }

        const instant = instantFromWallClock({ ...date, hour, minute }, timeZone);
        if (instant !== null && instant >= start) return new Date(instant);
      }
    }
  }

  return null;
}

// ============================================================================
// A reminder's moment
// ============================================================================

/** The clock a reminder is named in: `HH:MM`, 24-hour, in the member's zone. */
export const MemberClockSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'الوقت بصيغة HH:mm');

export interface ReminderMoment {
  /** The UTC instant the reminder fires. */
  at: Date;
  /** The wall clock in the member's zone, `HH:MM`. */
  clock: string;
  /** The calendar day in the member's zone, `YYYY-MM-DD`. */
  day: string;
  /** Whole days from the member's today: 0 today, 1 tomorrow. */
  dayOffset: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function dayNumber(date: CalendarDate): number {
  return Math.floor(Date.UTC(date.year, date.month - 1, date.day) / 86_400_000);
}

/**
 * The instant a member's reminder request names, in their own zone.
 *
 * Two shapes, matching how a person asks:
 *
 * - `afterMinutes` is a delay, so the server does the addition and no offset is
 *   ever guessed ("بعد ساعتين").
 * - `at` is a wall clock (`18:00`). Without `dayOffset` it is the next time that
 *   clock reads, today or tomorrow, which is what "الساعة 6" means at 20:00.
 *   With `dayOffset` it is that day (1 is tomorrow), and a time already past is
 *   refused rather than silently moved.
 *
 * The instant comes from `instantFromWallClock`, so a spring-forward hour that
 * never happens is null and a fall-back hour is one of its two readings —
 * never a fixed offset that lands an hour off (ADR-0184, decision 10).
 */
export function reminderMoment(
  input: { afterMinutes?: number; at?: string; dayOffset?: number },
  timeZone: string,
  now: Date = new Date()
): ReminderMoment | null {
  if (!isSupportedTimeZone(timeZone) || !Number.isFinite(now.getTime())) return null;

  const today: CalendarDate = wallClockAt(now.getTime(), timeZone);
  let at: number;
  let wall: WallClock;
  let dayOffset: number;

  if (input.afterMinutes !== undefined) {
    const minutes = input.afterMinutes;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60) return null;
    at = now.getTime() + minutes * 60_000;
    wall = wallClockAt(at, timeZone);
    dayOffset = dayNumber(wall) - dayNumber(today);
  } else if (input.at !== undefined && MemberClockSchema.safeParse(input.at).success) {
    const [hour, minute] = input.at.split(':').map(Number) as [number, number];
    const explicit = input.dayOffset;
    if (explicit !== undefined && (!Number.isInteger(explicit) || explicit < 0 || explicit > 7)) {
      return null;
    }

    // Without a day, the clock means the next time it reads; with one, the
    // member named a particular day and a time already past is their mistake
    // to hear rather than one to move.
    const offset = explicit ?? 0;
    let date = addDays({ year: today.year, month: today.month, day: today.day }, offset);
    let instant = instantFromWallClock({ ...date, hour, minute }, timeZone);

    if (explicit === undefined && instant !== null && instant <= now.getTime()) {
      date = addDays(date, 1);
      instant = instantFromWallClock({ ...date, hour, minute }, timeZone);
    }

    if (instant === null || instant <= now.getTime()) return null;
    at = instant;
    wall = { ...date, hour, minute };
    dayOffset = dayNumber(date) - dayNumber(today);
  } else {
    return null;
  }

  return {
    at: new Date(at),
    clock: `${pad2(wall.hour)}:${pad2(wall.minute)}`,
    day: dateKeyIn(new Date(at), timeZone),
    dayOffset,
  };
}

/** `18:00` as the member reads it: `6:00 م`. ASCII digits, always. */
export function formatMemberClock(clock: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!match) return clock;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = hour < 12 ? 'ص' : 'م';
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  return `${shown}:${pad2(minute)} ${suffix}`;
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

/**
 * The first instant strictly after `after` at which `schedule` fires in
 * `timeZone`, or null when it never does (a past one-shot, an impossible date,
 * an unsupported zone). This is what a creator writes to `next_run_at`, and a
 * runner reuses after a run to move the row forward.
 */
export function nextRunAt(
  schedule: string,
  timeZone: string,
  after: Date = new Date()
): Date | null {
  if (!isSupportedTimeZone(timeZone) || !Number.isFinite(after.getTime())) return null;

  const parsed = parseAgentTaskSchedule(schedule);
  if (!parsed) return null;

  if (parsed.kind === 'instant') {
    const instant = Date.parse(parsed.at);
    return instant > after.getTime() ? new Date(instant) : null;
  }

  const cron = parseCronExpression(parsed.expression);
  return cron ? nextCronOccurrence(cron, timeZone, after) : null;
}
