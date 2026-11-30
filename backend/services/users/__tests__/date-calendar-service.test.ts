import { describe, expect, it, vi } from 'vitest';

import type { DateCalendarRepository } from '@/backend/repositories/users/date-calendar-repository';
import { DateCalendarService } from '@/backend/services/users/date-calendar-service';

type Write = (userId: string, value: 'hijri' | 'gregorian') => Promise<void>;

function repository(
  read: () => Promise<'hijri' | 'gregorian'>,
  write: Write = vi.fn(async () => {})
): DateCalendarRepository & { write: Write } {
  return {
    get: vi.fn(read),
    set: (userId, value) => write(userId, value),
    write,
  };
}

describe('DateCalendarService', () => {
  it('reads the shipped default when no row exists or the read fails', async () => {
    const absent = repository(async () => 'hijri');
    expect(await new DateCalendarService(absent).read('member-1')).toBe('hijri');

    const failed = repository(async () => {
      throw new Error('offline');
    });
    expect(await new DateCalendarService(failed).read('member-1')).toBe('hijri');
  });

  it('stores the choice and answers what was stored', async () => {
    const write = vi.fn(async () => {});
    const service = new DateCalendarService(repository(async () => 'hijri', write));

    expect(await service.write('member-1', 'gregorian')).toBe('gregorian');
    expect(write).toHaveBeenCalledWith('member-1', 'gregorian');
  });
});
