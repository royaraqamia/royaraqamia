import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The scheduler-owned columns of `public.agent_tasks` (#2633).
 *
 * There is no local Supabase stack in this checkout, so the migration is the
 * production code path and these assertions read it: the Data API role cannot
 * write the scheduler's columns, the creation RPC writes the server's own
 * values, and the owner keeps only the member-editable columns.
 */

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270331000000_agent_tasks_server_owned.sql'),
  'utf8'
);

/** Comments stripped so prose about a rule cannot satisfy a pin for it. */
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

describe('the server-owned columns of public.agent_tasks (#2633)', () => {
  it('revokes table-wide INSERT/UPDATE and keeps only the member-editable columns', () => {
    expect(flat).toContain('revoke insert, update on public.agent_tasks from authenticated');
    expect(flat).toContain(
      'grant update (prompt, schedule, timezone, next_run_at) on public.agent_tasks to authenticated'
    );
    expect(flat).not.toMatch(/grant insert\b/);
    expect(flat).not.toMatch(/grant update\s+on public\.agent_tasks/);
  });

  it('creates tasks through a SECURITY DEFINER function that sets the server values', () => {
    const start = flat.indexOf('function public.create_agent_task');
    expect(start).toBeGreaterThanOrEqual(0);
    const body = flat.slice(start);

    expect(body).toContain('security definer');
    expect(body).toContain("set search_path = 'public'");
    expect(body).toContain('v_user_id uuid := auth.uid()');
    expect(body).toContain("when p_kind = 'reminder'");
    expect(body).toContain("jsonb_build_object('tokens', 0, 'toolcalls', 0, 'remotecalls', 0)");
    expect(body).toContain(
      "jsonb_build_object('tokens', 60000, 'toolcalls', 30, 'remotecalls', 10)"
    );
    expect(body).toContain('v_user_id,');
    expect(body).toContain("'active',");
    expect(body).toContain('0,');
    expect(body).toContain("'member'");
    expect(flat).toMatch(
      /revoke all on function public\.create_agent_task\(text, text, text, text, timestamptz\) from public, anon, authenticated/
    );
    expect(flat).toMatch(
      /grant execute on function public\.create_agent_task\(text, text, text, text, timestamptz\) to authenticated/
    );
  });

  it('documents its rollback', () => {
    expect(SQL).toContain('drop function if exists public.create_agent_task');
    expect(SQL).toContain('grant insert, update on public.agent_tasks to authenticated');
  });
});
