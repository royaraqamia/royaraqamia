import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2676: only the migration is the production path for the database half, so
 * these assertions read it. They pin the kind-filtered claim, reminders claimed
 * before model-bearing rows, and the backlog RPC both the tick and the workflow
 * read.
 */
const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270332000000_agent_tasks_continuous_drain.sql'),
  'utf8'
);
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

function functionBody(name: string): string {
  const start = flat.indexOf(`function public.${name}`);
  expect(start, `no definition of public.${name}`).toBeGreaterThanOrEqual(0);
  return flat.slice(start);
}

describe('the kind-filtered claim (#2676)', () => {
  it('keeps the lease, skip-locked and three-attempt rules while filtering kinds', () => {
    const body = functionBody('claim_agent_tasks');

    expect(body).toContain('p_kinds text[] default null');
    expect(body).toContain('(p_kinds is null or t.kind = any (p_kinds))');
    expect(body).toContain('for update of t skip locked');
    expect(body).toContain('lease_token = v_token');
    expect(body).toContain('attempts = t.attempts + 1');
    expect(body).toContain('t.attempts < 3');
  });

  it('claims due reminders before model-bearing rows so the fallback cannot starve one', () => {
    const body = functionBody('claim_agent_tasks');
    const order = body.slice(body.indexOf('order by'));
    expect(order).toContain("case when t.kind = 'reminder' then 0 else 1 end");
    expect(order.indexOf("t.kind = 'reminder'")).toBeLessThan(order.indexOf('t.next_run_at'));
  });

  it('is executable only by the service role', () => {
    expect(flat).toMatch(
      /revoke all on function public\.claim_agent_tasks\(integer, integer, text\[\]\) from public, anon, authenticated/
    );
    expect(flat).toMatch(
      /grant execute on function public\.claim_agent_tasks\(integer, integer, text\[\]\) to service_role/
    );
  });
});

describe('the backlog measurement (#2676)', () => {
  it('counts due active and expired-lease rows and reports the oldest next_run_at', () => {
    const body = functionBody('agent_task_backlog');

    expect(body).toContain('count(*)');
    expect(body).toContain('min(t.next_run_at)');
    expect(body).toContain('t.next_run_at <= now()');
    expect(body).toContain('t.attempts < 3');
    expect(body).toContain("t.status = 'active'");
    expect(body).toContain('t.lease_expires_at < now()');
    expect(flat).toMatch(
      /revoke all on function public\.agent_task_backlog\(text\[\]\) from public, anon, authenticated/
    );
    expect(flat).toMatch(
      /grant execute on function public\.agent_task_backlog\(text\[\]\) to service_role/
    );
  });
});
