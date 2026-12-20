import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2635 / ADR-0292: the member turn stream wakes on Realtime INSERTs from
 * `agent_turn_events`, with a one-RPC fallback read. There is no local
 * Supabase stack here, so the migration is pinned by reading it: the
 * publication guard refuses a table without RLS, the rollback is recorded, and
 * the tail RPC is service-role only.
 */
const SQL = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20270329000000_publish_agent_turn_events_for_tail.sql'
  ),
  'utf8'
);
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

describe('the turn event tail migration (ADR-0292)', () => {
  it('publishes agent_turn_events with the RLS publication guard and a rollback', () => {
    expect(flat).toContain('from pg_publication_tables');
    expect(flat).toContain("tablename = 'agent_turn_events'");
    expect(flat).toContain(
      'alter publication supabase_realtime add table public.agent_turn_events'
    );
    expect(flat).toContain('row level security is off');
    expect(SQL).toContain(
      '--   alter publication supabase_realtime drop table public.agent_turn_events;'
    );
  });

  it('reads events after the cursor and turn state in one service-role RPC', () => {
    expect(flat).toContain('create or replace function public.read_agent_turn_tail');
    expect(flat).toContain('ev.seq > p_after_seq');
    expect(flat).toContain('select t.state from public.agent_turns t where t.id = p_turn_id');
    expect(flat).toContain(
      'revoke all on function public.read_agent_turn_tail(uuid, bigint, integer) from public, anon, authenticated'
    );
    expect(flat).toContain(
      'grant execute on function public.read_agent_turn_tail(uuid, bigint, integer) to service_role'
    );
    expect(SQL).toContain(
      '--   drop function if exists public.read_agent_turn_tail(uuid, bigint, integer);'
    );
  });
});
