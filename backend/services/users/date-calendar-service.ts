import type { DateCalendarRepository } from '@/backend/repositories/users/date-calendar-repository';
import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/contracts/date-calendar';

/**
 * The account's calendar choice. A member with no row reads the shipped
 * default; the repository is the only thing that knows where it is stored.
 */
export class DateCalendarService {
  constructor(private readonly repository: DateCalendarRepository) {}

  async read(userId: string): Promise<DateCalendar> {
    try {
      return await this.repository.get(userId);
    } catch {
      return DEFAULT_DATE_CALENDAR;
    }
  }

  async write(userId: string, value: DateCalendar): Promise<DateCalendar> {
    await this.repository.set(userId, value);
    return value;
  }
}
