import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2058: there is no local Supabase stack here, so the migration is the
 * production path and these assertions read it. The failure was a 23505 on
 * `chat_agent_general_thread_idx`: archiving duplicates does not remove them
 * from an index that covers archived rows.
 */
const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270127000000_assistant_threads.sql'),
  'utf8'
);
const flat = SQL.replace(/--[^\n]*/g, ' ')
  .replace(/\s+/g, ' ')
  .toLowerCase();

describe('the one general thread migration (ADR-0113)', () => {
  it('takes archived duplicates out of the index instead of deleting them', () => {
    expect(flat).toContain(
      "set archived_at = coalesce(c.archived_at, now()), specialist_key = 'legacy-general-' || c.id::text"
    );
    expect(flat).toContain('from duplicates d where c.id = d.id and d.position > 1');
    expect(flat).not.toContain('delete from public.chat_conversations');
  });

  it('keeps one general thread for the member’s whole life', () => {
    expect(flat).toContain(
      "create unique index if not exists chat_agent_general_thread_idx on public.chat_conversations (created_by) where kind = 'agent' and specialist_key is null;"
    );
    expect(flat).not.toContain('and specialist_key is null and archived_at is null');
  });

  it('stays inside the specialist_key length check', () => {
    expect(flat).toContain('char_length(specialist_key) between 1 and 80');
    expect('legacy-general-'.length + 36).toBeLessThanOrEqual(80);
  });

  it('still declares the retired trigger and function', () => {
    expect(SQL).toContain(
      '-- @safety-replace: trg_chat_conversations_one_agent_thread -> chat_agent_general_thread_idx (ADR-0113)'
    );
    expect(SQL).toContain(
      '-- @safety-replace: private.enforce_one_agent_thread() -> chat_agent_general_thread_idx (ADR-0113)'
    );
  });
});
