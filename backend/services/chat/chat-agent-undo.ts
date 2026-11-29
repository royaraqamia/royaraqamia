import { CHAT_AGENT_TOOLS } from '@/shared/contracts/chat-agent-actions';

/**
 * The inverse of a write a scheduled run made without a witness (ADR-0184
 * decision 5, #1446).
 *
 * Only effects whose previous state is named by the audit row itself are
 * reversible: a row the run created can be deleted, and a state it set to one
 * value can be set back to the other. An edit whose old value was never stored
 * is deliberately absent — the digest says it cannot be undone instead of
 * offering a card that would guess. The undo runs later, on the member's own
 * confirmation, so it can cross a tier the unattended run could not.
 */
export const CHAT_AGENT_UNDO_TOOL = 'undo_effect';

export interface UndoCall {
  tool: string;
  args: Record<string, unknown>;
  /** The Arabic label of the inverse, for the card and the digest. */
  label: string;
}

export interface UndoableEffect {
  tool: string;
  args: Record<string, unknown>;
  result: Record<string, unknown> | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function inverse(tool: string, args: Record<string, unknown>): UndoCall {
  return {
    tool,
    args,
    label: CHAT_AGENT_TOOLS[tool as keyof typeof CHAT_AGENT_TOOLS]?.label ?? '',
  };
}

/**
 * The row a granted call writes nests the tool's answer under `result`
 * (#1438), while a confirmed card keeps it at the top level. Read both so the
 * same rule serves an undo of either kind of effect.
 */
export function undoCallFor(effect: UndoableEffect): UndoCall | null {
  const answer = object(effect.result?.result) ?? effect.result ?? {};

  switch (effect.tool) {
    case 'record_expense': {
      const expenseId = text(answer.expense_id);
      // The delete tool names the row by its description; a run with no
      // description has nothing safe to name, so it stays irreversible.
      const name = text(effect.args.description);
      return expenseId && name ? inverse('delete_expense', { expense_id: expenseId, name }) : null;
    }
    case 'create_note': {
      const id = text(answer.note_id);
      const name = text(answer.name);
      return id && name ? inverse('delete_note', { id, name }) : null;
    }
    case 'create_link': {
      const code = text(answer.code);
      return code ? inverse('delete_link', { code }) : null;
    }
    case 'create_habit': {
      const id = text(answer.habit_id);
      const name = text(answer.name);
      return id && name ? inverse('delete_habit', { id, name }) : null;
    }
    case 'create_post_draft': {
      const id = text(answer.post_id);
      return id ? inverse('delete_post', { id }) : null;
    }
    case 'toggle_log': {
      const habitId = text(effect.args.habit_id);
      const date = text(effect.args.date);
      return habitId && date && typeof effect.args.completed === 'boolean'
        ? inverse('toggle_log', {
            habit_id: habitId,
            date,
            completed: !effect.args.completed,
          })
        : null;
    }
    case 'set_post_like': {
      const slug = text(effect.args.slug);
      return slug && typeof effect.args.liked === 'boolean'
        ? inverse('set_post_like', { slug, liked: !effect.args.liked })
        : null;
    }
    default:
      return null;
  }
}
