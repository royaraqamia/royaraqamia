import { describe, expect, it } from 'vitest';

import { undoCallFor } from '@/backend/services/chat/chat-agent-undo';

/**
 * Only inverses whose target is named by the audit row are offered (#1446).
 * An edit whose old value was never stored is absent by design: the digest
 * says it cannot be undone rather than guessing at the previous value.
 */
describe('the inverse of a run effect (#1446)', () => {
  it('deletes a created expense only when the row can name it', () => {
    expect(
      undoCallFor({
        tool: 'record_expense',
        args: { amount: 5, category: 'قهوة', description: 'قهوة الصباح' },
        result: { result: { expense_id: 'expense-1' } },
      })
    ).toEqual({
      tool: 'delete_expense',
      args: { expense_id: 'expense-1', name: 'قهوة الصباح' },
      label: expect.any(String),
    });

    expect(
      undoCallFor({
        tool: 'record_expense',
        args: { amount: 5, category: 'قهوة' },
        result: { result: { expense_id: 'expense-1' } },
      })
    ).toBeNull();
  });

  it('deletes a note or a link by what the run actually wrote', () => {
    expect(
      undoCallFor({
        tool: 'create_note',
        args: { body: 'قائمة' },
        result: { result: { note_id: 'note-1', name: 'قائمة' } },
      })
    ).toMatchObject({ tool: 'delete_note', args: { id: 'note-1', name: 'قائمة' } });

    expect(
      undoCallFor({
        tool: 'create_link',
        args: { url: 'https://example.test' },
        result: { result: { code: 'abc12345' } },
      })
    ).toMatchObject({ tool: 'delete_link', args: { code: 'abc12345' } });
  });

  it('flips a state the run set to one value', () => {
    expect(
      undoCallFor({
        tool: 'toggle_log',
        args: { habit_id: 'habit-1', date: '2026-11-29', completed: true },
        result: null,
      })
    ).toMatchObject({
      tool: 'toggle_log',
      args: { habit_id: 'habit-1', date: '2026-11-29', completed: false },
    });

    expect(
      undoCallFor({
        tool: 'set_post_like',
        args: { slug: 'a-post', liked: true },
        result: null,
      })
    ).toMatchObject({ tool: 'set_post_like', args: { slug: 'a-post', liked: false } });
  });

  it('offers nothing for an edit or a deletion whose previous value is gone', () => {
    for (const tool of [
      'edit_expense',
      'update_note',
      'delete_expense',
      'create_reminder',
      'remember',
    ]) {
      expect(undoCallFor({ tool, args: {}, result: { result: { note_id: 'note-1' } } })).toBeNull();
    }
  });
});
