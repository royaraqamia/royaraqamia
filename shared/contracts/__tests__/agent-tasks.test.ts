import { describe, expect, it } from 'vitest';

import {
  AgentTaskScheduleSchema,
  MemberClockSchema,
  MemberTimeZoneSchema,
  isSupportedTimeZone,
  nextRunAt,
  parseAgentTaskSchedule,
  reminderMoment,
} from '@/shared/contracts/agent-tasks';
import {
  formatMemberClock,
  formatReminderDay,
  formatReminderDelay,
} from '@/shared/contracts/reminder-copy';
import { damascusDateKey, dateKeyIn } from '@/shared/time';

/**
 * The member's clock and the product's clock (ADR-0184 decision 10, #1443).
 *
 * A task fires at 06:00 *where the member is*; every meter still resets at
 * Damascus midnight (ADR-0093). These two facts share one `Date` and one
 * `Intl`, so the tests pin them together: the reminder instant, the member's
 * calendar date at that instant, and the Damascus date at that same instant.
 */

describe('isSupportedTimeZone', () => {
  it('accepts the zones the engine can schedule in', () => {
    expect(isSupportedTimeZone('Asia/Damascus')).toBe(true);
    expect(isSupportedTimeZone('Asia/Tokyo')).toBe(true);
    expect(isSupportedTimeZone('Europe/Berlin')).toBe(true);
    // The canonical list omits UTC; it is still a useful member zone.
    expect(isSupportedTimeZone('UTC')).toBe(true);
  });

  it('refuses an offset, an alias-shaped guess and an empty name', () => {
    expect(isSupportedTimeZone('+03:00')).toBe(false);
    expect(isSupportedTimeZone('Damascus')).toBe(false);
    expect(isSupportedTimeZone('Mars/Olympus')).toBe(false);
    expect(isSupportedTimeZone('')).toBe(false);
  });

  it('is the validator the profile and the task share', () => {
    expect(MemberTimeZoneSchema.safeParse('Asia/Damascus').success).toBe(true);
    const refused = MemberTimeZoneSchema.safeParse('Damascus');
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe('المنطقة الزمنية غير صالحة');
  });
});

describe('parseAgentTaskSchedule', () => {
  it('reads a five-field cron expression', () => {
    expect(parseAgentTaskSchedule('0 6 * * *')).toEqual({
      kind: 'cron',
      expression: '0 6 * * *',
    });
    expect(parseAgentTaskSchedule('*/15 9-17 * * 1-5')).toEqual({
      kind: 'cron',
      expression: '*/15 9-17 * * 1-5',
    });
  });

  it('normalises an instant that carries an offset', () => {
    expect(parseAgentTaskSchedule('2026-11-28T06:00:00+03:00')).toEqual({
      kind: 'instant',
      at: '2026-11-28T03:00:00.000Z',
    });
  });

  it('refuses a local time that names no instant', () => {
    expect(parseAgentTaskSchedule('2026-11-28T06:00:00')).toBeNull();
  });

  it('refuses a date the calendar does not have', () => {
    expect(parseAgentTaskSchedule('2026-02-30T06:00:00Z')).toBeNull();
  });

  it('refuses a grammar the product did not promise', () => {
    // Names, @daily, six fields and an out-of-range minute are not the two
    // shapes the contract stores; guessing one of them is how a reminder lands
    // on a different day.
    expect(parseAgentTaskSchedule('@daily')).toBeNull();
    expect(parseAgentTaskSchedule('0 6 * * MON')).toBeNull();
    expect(parseAgentTaskSchedule('0 0 6 * * *')).toBeNull();
    expect(parseAgentTaskSchedule('0 25 * * *')).toBeNull();
    expect(parseAgentTaskSchedule('61 6 * * *')).toBeNull();
  });

  it('is the validator a creation path uses', () => {
    expect(AgentTaskScheduleSchema.safeParse('0 6 * * *').success).toBe(true);
    const refused = AgentTaskScheduleSchema.safeParse('every morning');
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe('الجدول غير صالح');
  });
});

describe('nextRunAt, in the member zone', () => {
  it('fires a 06:00 reminder at 06:00 in Riyadh, which is 03:00 UTC', () => {
    const fire = nextRunAt('0 6 * * *', 'Asia/Riyadh', new Date('2026-11-27T12:00:00Z'));
    expect(fire?.toISOString()).toBe('2026-11-28T03:00:00.000Z');
  });

  it('keeps today when the minute has not passed', () => {
    const fire = nextRunAt('0 6 * * *', 'Asia/Riyadh', new Date('2026-11-28T02:59:00Z'));
    expect(fire?.toISOString()).toBe('2026-11-28T03:00:00.000Z');
  });

  it('is strictly after the moment asked, so a run cannot fire twice', () => {
    const fire = nextRunAt('0 6 * * *', 'Asia/Riyadh', new Date('2026-11-28T03:00:00Z'));
    expect(fire?.toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });

  it('reads the wall clock across a spring-forward, not a fixed offset', () => {
    // 06:00 in Berlin is 05:00 UTC in winter and 04:00 UTC once CEST begins.
    const fire = nextRunAt('0 6 * * *', 'Europe/Berlin', new Date('2026-03-28T12:00:00Z'));
    expect(fire?.toISOString()).toBe('2026-03-29T04:00:00.000Z');
  });

  it('reads the wall clock across a fall-back too', () => {
    const fire = nextRunAt('0 6 * * *', 'Europe/Berlin', new Date('2026-10-24T12:00:00Z'));
    expect(fire?.toISOString()).toBe('2026-10-25T05:00:00.000Z');
  });

  it('honours a weekday field', () => {
    // Sunday 29 November 2026, 12:00 UTC; the next Monday 06:00 is 03:00 UTC.
    const fire = nextRunAt('0 6 * * 1', 'Asia/Riyadh', new Date('2026-11-29T12:00:00Z'));
    expect(fire?.toISOString()).toBe('2026-11-30T03:00:00.000Z');
  });

  it('answers a one-shot once, and never after it passed', () => {
    const at = new Date('2026-12-01T08:00:00Z');
    expect(nextRunAt('2026-12-01T12:00:00+03:00', 'Asia/Riyadh', at)).toEqual(
      new Date('2026-12-01T09:00:00Z')
    );
    expect(
      nextRunAt('2026-12-01T12:00:00+03:00', 'Asia/Riyadh', new Date('2026-12-02T00:00:00Z'))
    ).toBeNull();
  });

  it('answers null for a date that never occurs, and for an unknown zone', () => {
    expect(nextRunAt('0 0 31 2 *', 'Asia/Riyadh', new Date('2026-01-01T00:00:00Z'))).toBeNull();
    expect(nextRunAt('0 6 * * *', 'Damascus', new Date('2026-01-01T00:00:00Z'))).toBeNull();
  });
});

describe('a reminder names its moment in the member zone (#1445)', () => {
  it('adds a delay on the server, never by guessing an offset', () => {
    const moment = reminderMoment(
      { afterMinutes: 120 },
      'Asia/Riyadh',
      new Date('2026-11-27T12:00:00Z')
    );

    expect(moment?.at.toISOString()).toBe('2026-11-27T14:00:00.000Z');
    expect(moment?.clock).toBe('17:00');
    expect(moment?.day).toBe('2026-11-27');
    expect(moment?.dayOffset).toBe(0);
  });

  it('reads a wall clock today when it has not passed', () => {
    const moment = reminderMoment({ at: '18:00' }, 'Asia/Riyadh', new Date('2026-11-27T12:00:00Z'));

    expect(moment?.at.toISOString()).toBe('2026-11-27T15:00:00.000Z');
    expect(moment?.clock).toBe('18:00');
    expect(moment?.dayOffset).toBe(0);
  });

  it('rolls an unnamed day to tomorrow when the clock has passed', () => {
    // 19:00 in Riyadh; "الساعة 6" means the next 18:00, not a time in the past.
    const moment = reminderMoment({ at: '18:00' }, 'Asia/Riyadh', new Date('2026-11-27T16:00:00Z'));

    expect(moment?.at.toISOString()).toBe('2026-11-28T15:00:00.000Z');
    expect(moment?.dayOffset).toBe(1);
  });

  it('keeps the wall-clock time across a spring-forward', () => {
    // 06:00 in Berlin is 05:00 UTC in winter and 04:00 UTC once CEST begins;
    // the reminder named tomorrow's 06:00, so it fires at tomorrow's 06:00.
    const moment = reminderMoment(
      { at: '06:00', dayOffset: 1 },
      'Europe/Berlin',
      new Date('2026-03-28T12:00:00Z')
    );

    expect(moment?.at.toISOString()).toBe('2026-03-29T04:00:00.000Z');
    expect(moment?.clock).toBe('06:00');
    expect(moment?.day).toBe('2026-03-29');
  });

  it('refuses a named day whose time is already past', () => {
    // Explicit day 0 at 18:00, asked at 19:00: the member named a past moment,
    // and moving it silently is how a reminder lands on another day.
    expect(
      reminderMoment({ at: '18:00', dayOffset: 0 }, 'Asia/Riyadh', new Date('2026-11-27T16:00:00Z'))
    ).toBeNull();
  });

  it('refuses an hour the zone skips, and an impossible request', () => {
    // Berlin removes 02:00-03:00 on 29 March 2026.
    expect(
      reminderMoment(
        { at: '02:30', dayOffset: 1 },
        'Europe/Berlin',
        new Date('2026-03-28T12:00:00Z')
      )
    ).toBeNull();
    expect(reminderMoment({ afterMinutes: 0 }, 'Asia/Riyadh')).toBeNull();
    expect(reminderMoment({ at: '25:00' }, 'Asia/Riyadh')).toBeNull();
    expect(reminderMoment({ at: '18:00' }, 'Damascus')).toBeNull();
  });

  it('is the clock schema the reminder creation path shares', () => {
    expect(MemberClockSchema.safeParse('18:00').success).toBe(true);
    expect(MemberClockSchema.safeParse('6:00 pm').success).toBe(false);
  });
});

describe('the reminder copy reads in the member’s own frame', () => {
  it('draws the wall clock as Arabic 12-hour time with ASCII digits', () => {
    expect(formatMemberClock('18:00')).toBe('6:00 م');
    expect(formatMemberClock('06:05')).toBe('6:05 ص');
    expect(formatMemberClock('00:30')).toBe('12:30 ص');
    expect(formatMemberClock('12:00')).toBe('12:00 م');
  });

  it('names a delay with the Arabic dual and plural', () => {
    expect(formatReminderDelay(120)).toBe('ساعتين');
    expect(formatReminderDelay(90)).toBe('ساعة و30 دقيقة');
    expect(formatReminderDelay(45)).toBe('45 دقيقة');
    expect(formatReminderDelay(60)).toBe('ساعة');
    expect(formatReminderDelay(180)).toBe('3 ساعات');
  });

  it('names the day only when it is not today', () => {
    expect(formatReminderDay(0)).toBe('');
    expect(formatReminderDay(1)).toBe('غداً ');
    expect(formatReminderDay(2)).toBe('بعد يومين ');
    expect(formatReminderDay(3)).toBe('بعد 3 أيام ');
  });
});

describe('the two clocks are separate', () => {
  it('starts the member day in Tokyo while Damascus is still on the day before', () => {
    // 00:30 on 28 November in Tokyo is 15:30 UTC on the 27th, and 18:30 on the
    // 27th in Damascus: the member's day has turned, the meter's has not.
    const fire = nextRunAt('30 0 * * *', 'Asia/Tokyo', new Date('2026-11-27T12:00:00Z'))!;

    expect(fire.toISOString()).toBe('2026-11-27T15:30:00.000Z');
    expect(dateKeyIn(fire, 'Asia/Tokyo')).toBe('2026-11-28');
    expect(damascusDateKey(fire)).toBe('2026-11-27');
  });

  it('still flips the meter day at Damascus midnight, not at the reminder', () => {
    const before = new Date('2026-11-27T20:59:00Z');
    const atMidnight = new Date('2026-11-27T21:00:00Z');

    expect(damascusDateKey(before)).toBe('2026-11-27');
    expect(damascusDateKey(atMidnight)).toBe('2026-11-28');
    // The reminder's own instant (15:30 UTC) sits before that flip, so a task
    // that runs then has not spent a new day's allowance.
    expect(dateKeyIn(before, 'Asia/Tokyo')).toBe('2026-11-28');
  });
});
