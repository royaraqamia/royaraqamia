import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type { ChatAgentToolsDeps } from '@/backend/services/chat/chat-agent-tools-deps';
import type { AssistantOpening } from '@/shared/contracts/chat';
import { damascusDateKey } from '@/shared/time';

/**
 * The assistant's first screen, from the member's own rows (ADR-0183, #1859,
 * #1918).
 *
 * The screen is one member-specific line and nothing else since 2026-12-10: the
 * questions the registry projected were withdrawn at the owner's request, so the
 * opening no longer reads the tool registry at all and the registry no longer
 * carries an ask to advertise. What remains is the lead — best effort, because a
 * product with no rows, or a read that fails, simply leaves the mark and title
 * with no sentence rather than making the first screen an error page.
 */

export interface AssistantOpeningDeps {
  habits: ChatAgentToolsDeps['habits'];
  spendtrack: ChatAgentToolsDeps['spendtrack'];
}

/** A member-specific line, or null when there is nothing honest to lead with. */
export async function assistantOpeningLead(
  userId: string,
  supabase: SupabaseClient<Database>,
  deps: AssistantOpeningDeps
): Promise<string | null> {
  const today = damascusDateKey();

  try {
    const { service: habits } = deps.habits.createService(userId, supabase);
    const [all, logs] = await Promise.all([habits.getAllHabits(), habits.getLogs(today, today)]);
    const done = new Set(logs.filter((log) => log.completed).map((log) => log.habitId));
    const pending = all.filter(
      (habit) =>
        !habit.archived && !habit.deletedAt && habit.frequency === 'daily' && !done.has(habit.id)
    ).length;

    if (pending === 1) return 'عندك عادة واحدة لم تُنجز اليوم';
    if (pending === 2) return 'عندك عادتان لم تُنجزا اليوم';
    if (pending > 2) return `عندك ${pending} عادات لم تُنجز اليوم`;
  } catch {
    // A product the member has never opened still gives the assistant a first
    // screen: the mark and title carry it.
  }

  try {
    const spendtrack = deps.spendtrack.createService(supabase);
    const total = await spendtrack.getTotalExpenses(userId, `${today.slice(0, 7)}-01`, today, null);
    if (total && total > 0) {
      return `مصروفاتك هذا الشهر ${new Intl.NumberFormat('en-US').format(total)}`;
    }
  } catch {
    // Same rule as habits: no data is a state, not a failed screen.
  }

  return null;
}

/** The whole opening read: the member's own line. */
export async function assistantOpening(
  userId: string,
  supabase: SupabaseClient<Database>,
  deps: AssistantOpeningDeps
): Promise<AssistantOpening> {
  return { lead: await assistantOpeningLead(userId, supabase, deps) };
}
