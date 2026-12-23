import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2009 / ADR-0233: there is no local Supabase stack here, so the migration is
 * the production path and these assertions read it. What is pinned is the
 * issue's acceptance: one open turn per thread, a claim two runners cannot race,
 * a member-readable cursor buffer, an idempotent answer, and a terminal path
 * for a turn whose runner never came back.
 */
const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270121000000_durable_turn.sql'),
  'utf8'
);
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

function bodyOf(name: string): string {
  const at = flat.indexOf(`function public.${name}`);
  expect(at, `no definition of public.${name}`).toBeGreaterThanOrEqual(0);
  return flat.slice(at);
}

describe('the durable turn schema (ADR-0233)', () => {
  it('makes one open turn per thread durable, not just a session lock', () => {
    expect(flat).toContain('create unique index if not exists agent_turns_one_open_per_thread');
    expect(flat).toContain("where state in ('queued', 'running')");
    expect(bodyOf('claim_queued_agent_turn')).toContain('pg_advisory_xact_lock');
  });

  it('claims the oldest queued turn with a lock another runner skips', () => {
    const body = bodyOf('claim_queued_agent_turn');
    expect(body).toContain('for update skip locked');
    expect(body).toContain("t.state = 'queued'");
    expect(body).toContain('order by t.created_at, t.id');
    expect(body).toContain("set state = 'running'");
    expect(body).toContain('resumes = t.resumes + 1');
  });

  it('prunes a member-readable buffer without opening a second read path', () => {
    expect(flat).toContain('create table if not exists public.agent_turn_events');
    expect(flat).toContain('seq bigint generated always as identity primary key');
    expect(flat).toContain('create index if not exists idx_agent_turn_events_turn_seq');
    expect(flat).toContain('create policy "members read their turn events"');
    expect(flat).toContain('private.agent_turn_is_mine(turn_id)');
    expect(flat).toContain("t.settled_at < now() - interval '24 hours'");
  });

  it('makes the answer idempotent per turn and projects the phase on state change', () => {
    expect(flat).toContain('add column if not exists turn_id uuid references public.agent_turns');
    expect(flat).toContain('create unique index if not exists chat_messages_turn_id_key');
    expect(flat).toContain('add column if not exists turn_phase text');
    expect(flat).toContain("check (turn_phase is null or turn_phase in ('waiting', 'running'))");
    expect(flat).toContain('after update of state on public.agent_turns');
  });

  it('fails a turn whose runner never returned, on every path', () => {
    const wake = bodyOf('wake_agent_turns');
    expect(wake).toContain("state in ('queued', 'running')");
    expect(wake).toContain("set state = 'failed'");
    expect(wake).toContain("now() - interval '10 minutes'");
    expect(wake).toContain('insert into public.agent_turn_events (turn_id, kind, payload)');
    expect(flat).toMatch(
      /grant execute on function public\.claim_queued_agent_turn\(\) to service_role/
    );
  });
});

describe('the real-phase projection migration', () => {
  const realPhase = withoutComments(
    readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20270342000000_chat_turn_phase_json.sql'),
      'utf8'
    )
  )
    .replace(/\s+/g, ' ')
    .toLowerCase();

  it('drops the queue-era constraint and clears the legacy waiting phase', () => {
    expect(realPhase).toContain('drop constraint if exists chat_conversations_turn_phase');
    expect(realPhase).toContain("where turn_phase = 'waiting'");
    // The old constraint would refuse the JSON value, so it is dropped first.
    expect(
      realPhase.indexOf('drop constraint if exists chat_conversations_turn_phase')
    ).toBeLessThan(realPhase.indexOf("where turn_phase = 'running'"));
  });

  it('clears the projected phase on a terminal state and never sets running on claim', () => {
    expect(realPhase).toContain("new.state in ('settled', 'failed', 'cancelled')");
    expect(realPhase).toContain('set turn_phase = null');
    expect(realPhase).not.toContain("set turn_phase = 'running'");
  });
});
