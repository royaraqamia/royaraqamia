import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The runner's database half (#1444): the lease, the run record and the two
 * stops. There is no local Supabase stack in this checkout, so the migration is
 * the production code path and these assertions read it.
 *
 * What is pinned is the issue's acceptance: two runners cannot claim one row (a
 * `for update ... skip locked` claim whose update is conditional on a fresh
 * lease), a dead lease is retried twice and then failed, the member's stop is
 * read by the claim itself, and only the service role writes a run.
 */

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270118000000_agent_task_runs.sql'),
  'utf8'
);

/** Comments stripped so prose about a rule cannot satisfy a pin for it. */
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

function functionBody(name: string): string {
  const start = flat.indexOf(`function public.${name}`);
  expect(start, `no definition of public.${name}`).toBeGreaterThanOrEqual(0);
  return flat.slice(start);
}

describe('the claim (ADR-0184 decision 2)', () => {
  it('locks the due rows and skips the ones another runner holds', () => {
    const body = functionBody('claim_agent_tasks');

    expect(body).toContain('for update of t skip locked');
    // The update is the same statement as the lock, not a read beside a write.
    expect(body).toContain('update public.agent_tasks t');
    expect(body).toContain('lease_token = v_token');
    expect(body).toContain('attempts = t.attempts + 1');
    expect(body).toContain('t.attempts < 3');
  });

  it('reads the member stop, and claims an expired lease as well as a due row', () => {
    const body = functionBody('claim_agent_tasks');

    expect(body).toContain('coalesce(u.agent_tasks_paused, false) = false');
    expect(body).toContain("t.status = 'active'");
    expect(body).toContain("t.status = 'running'");
    expect(body).toContain('t.lease_expires_at < now()');
  });

  it('is executable only by the service role', () => {
    expect(flat).toMatch(
      /revoke all on function public\.claim_agent_tasks\(integer, integer\) from public, anon, authenticated/
    );
    expect(flat).toMatch(
      /grant execute on function public\.claim_agent_tasks\(integer, integer\) to service_role/
    );
  });
});

describe('the reaper (ADR-0184 decision 2)', () => {
  it('fails a lapsed third attempt and closes stale run records', () => {
    const body = functionBody('reap_agent_tasks');

    expect(body).toContain("set state = 'failed'");
    expect(body).toContain("r.state = 'running'");
    expect(body).toContain('t.attempts >= 3');
    expect(body).toContain('t.lease_expires_at < now()');
    expect(body).toContain("set status = 'failed'");
    expect(body).toContain('next_run_at = null');
  });

  it('is executable only by the service role', () => {
    expect(flat).toMatch(
      /revoke all on function public\.reap_agent_tasks\(\) from public, anon, authenticated/
    );
    expect(flat).toMatch(/grant execute on function public\.reap_agent_tasks\(\) to service_role/);
  });
});

describe('the run record (ADR-0184 decisions 5 and 6)', () => {
  it('keeps one row per attempt with its spend and its digest', () => {
    for (const column of [
      'task_id uuid not null',
      'user_id uuid not null',
      'state text not null',
      'started_at timestamptz not null',
      'finished_at timestamptz',
      'tokens integer not null',
      'tool_calls integer not null',
      'remote_calls integer not null',
      'message_id uuid',
      'result text',
      'error text',
    ]) {
      expect(flat).toContain(column);
    }

    expect(flat).toContain('references public.agent_tasks (id) on delete cascade');
    expect(flat).toContain('references auth.users (id) on delete cascade');
  });

  it('is member-readable, service-role-writable, and owner-only under RLS', () => {
    const start = flat.indexOf('create table if not exists public.agent_task_runs');
    const end = flat.indexOf('create or replace function public.claim_agent_tasks');
    const table = flat.slice(start, end);

    expect(table).toContain('enable row level security');
    expect(table).toContain('for select');
    expect(table).toContain('user_id = (select auth.uid())');
    expect(table).not.toContain('for insert');
    expect(table).not.toContain('for update');
    expect(table).not.toContain('for delete');
    expect(table).toMatch(/revoke all on public\.agent_task_runs from anon, authenticated/);
    expect(table).toMatch(/grant select on public\.agent_task_runs to authenticated/);
    expect(table).toMatch(/grant all on public\.agent_task_runs to service_role/);
  });
});

describe('the day budget (ADR-0184 decision 6)', () => {
  it('sums the Damascus day, and the deployment sum is service-role only', () => {
    const body = functionBody('agent_task_budget_used');

    expect(body).toContain('sum(r.tokens)');
    expect(body).toContain('sum(r.tool_calls)');
    expect(body).toContain('sum(r.remote_calls)');
    expect(body).toContain("at time zone 'asia/damascus'");
    expect(body).toContain('p_user_id is null or r.user_id = p_user_id');
    expect(flat).toMatch(
      /revoke all on function public\.agent_task_budget_used\(uuid\) from public, anon, authenticated/
    );
    expect(flat).toMatch(
      /grant execute on function public\.agent_task_budget_used\(uuid\) to service_role/
    );
  });
});

describe('the two stops (ADR-0184 decision 7)', () => {
  it('gives the member a switch they own, and nobody else', () => {
    expect(flat).toContain(
      'alter table public.users add column if not exists agent_tasks_paused boolean not null default false'
    );
    expect(flat).toContain('grant update (agent_tasks_paused) on public.users to authenticated');
  });

  it('adds the lease to the task row without letting attempts exceed three', () => {
    expect(flat).toContain('add column if not exists lease_token uuid');
    expect(flat).toContain('add column if not exists lease_expires_at timestamptz');
    expect(flat).toContain('add column if not exists attempts integer not null default 0');
    expect(flat).toContain('agent_tasks_attempts check (attempts between 0 and 3)');
  });
});
