import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/contracts/date-calendar';

/**
 * The member's calendar choice, and nothing else about dates.
 *
 * `user_settings` is created lazily: most accounts have no row until they
 * change a setting. A read with no row answers the shipped default, and a
 * write upserts only this column, so a member's currency is never touched.
 * RLS keeps the row owner-only; this repository does not rely on that alone.
 */
export interface DateCalendarRepository {
  get(userId: string): Promise<DateCalendar>;
  set(userId: string, value: DateCalendar): Promise<void>;
}

export function createDateCalendarRepository(
  supabase: SupabaseClient<Database>
): DateCalendarRepository {
  return {
    async get(userId) {
      const { data, error } = await supabase
        .from('user_settings')
        .select('date_calendar')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      return (data?.date_calendar as DateCalendar | undefined) ?? DEFAULT_DATE_CALENDAR;
    },

    async set(userId, value) {
      const { error } = await supabase.from('user_settings').upsert(
        {
          user_id: userId,
          date_calendar: value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (error) throw error;
    },
  };
}
