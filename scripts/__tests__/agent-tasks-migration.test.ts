import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * `public.agent_tasks` is the row a scheduled run is claimed from (ADR-0184
 * decisions 1 and 10, #1443). There is no local Supabase stack, so the migration
 * is the production code path and these assertions read it: the last file that
 * creates the table.
 *
 * What is pinned here is the issue's acceptance, not the comment header:
 *
 * - the row carries every column decision 1 names, and `tier_ceiling` cannot
 *   exceed 1;
 * - the member's zone is on the profile row, defaults to Damascus, and is
 *   validated in shape while the contract validates the IANA name;
 * - a task's zone is a snapshot with no default: a task cannot be created
 *   without the zone it means, and it is not a foreign key to the profile;
 * - only the member reaches their tasks, in all four directions, and deleting
 *   the account takes them;
 * - the drain's partial index and the grants exist, because RLS chooses rows and
 *   grants decide whether the role reaches the table at all.
 */

const migrationsDir = resolve(process.cwd(), 'supabase/migrations');
const CREATE = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.agent_tasks\s*\(/i;

/** Comments stripped so prose about a rule cannot satisfy a pin for it. */
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');

/** One line, lower case, single-spaced: substrings survive the SQL formatting. */
const flatten = (sql: string) => sql.replace(/\s+/g, ' ').trim().toLowerCase();

function latestDefinition(): { file: string; sql: string; source: string } {
  let latest: { file: string; sql: string; source: string } | undefined;

  for (const file of readdirSync(migrationsDir)
    .filter((entry) => entry.endsWith('.sql'))
    .sort()) {
    const source = withoutComments(readFileSync(resolve(migrationsDir, file), 'utf8'));
    if (!CREATE.test(source)) continue;
    latest = { file, sql: flatten(source), source };
  }

  expect(latest, 'no migration creates public.agent_tasks').toBeDefined();
  return latest as { file: string; sql: string; source: string };
}

const { file, sql, source } = latestDefinition();
const tableBody = flatten(
  /create table if not exists public\.agent_tasks \(([\s\S]*?)\n\);/i.exec(source)?.[1] ?? ''
);

/** Each `create policy "name" ... ;` block, so a clause is read where it lives. */
function policies(): { name: string; block: string }[] {
  const starts = [...sql.matchAll(/create policy "([^"]+)"/g)];
  return starts.map((match, index) => {
    const start = match.index ?? 0;
    const end = starts[index + 1]?.index ?? sql.length;
    return { name: match[1] as string, block: sql.slice(start, end) };
  });
}

describe(`public.agent_tasks (${file})`, () => {
  it('carries every column decision 1 names', () => {
    for (const column of [
      'id uuid primary key',
      'user_id uuid not null',
      'kind text not null',
      'prompt text not null',
      'schedule text not null',
      'timezone text not null',
      'next_run_at timestamptz',
      'tier_ceiling smallint not null default 1',
      'budget jsonb not null',
      "status text not null default 'active'",
      'last_run_at timestamptz',
      'last_result text',
      'created_by text not null',
    ]) {
      expect(tableBody, `missing column: ${column}`).toContain(column);
    }
  });

  it('cannot raise the ceiling above tier 1', () => {
    expect(tableBody).toContain(
      'constraint agent_tasks_tier_ceiling check (tier_ceiling between 0 and 1)'
    );
  });

  it('snapshots the zone, so a profile change cannot move the task', () => {
    // No default: a task cannot be created without the zone it means.
    expect(tableBody).toContain('timezone text not null');
    expect(tableBody).not.toContain('timezone text not null default');
    // And it is a copy, not a second read of the profile row.
    expect(tableBody).not.toContain('references public.users');
  });

  it('keeps the profile zone, defaults it to Damascus, and grants the column', () => {
    expect(sql).toContain(
      "add column if not exists timezone text not null default 'asia/damascus'"
    );
    expect(sql).toContain('grant update (timezone) on public.users to authenticated');
    expect(sql).toContain('constraint users_timezone_shape check');
  });

  it('only schedules an active row that names a time', () => {
    expect(tableBody).toContain("kind in ('reminder', 'digest', 'task')");
    expect(tableBody).toContain("status in ('active', 'paused', 'running', 'failed', 'done')");
    expect(tableBody).toContain("status <> 'active' or next_run_at is not null");
  });

  it('keeps the budget three non-negative integers', () => {
    expect(tableBody).toContain("budget ? 'tokens'");
    expect(tableBody).toContain("budget ? 'toolcalls'");
    expect(tableBody).toContain("budget ? 'remotecalls'");
    expect(tableBody).toContain("(budget ->> 'tokens') ~ '^[0-9]+$'");
  });

  it('turns row level security on', () => {
    expect(sql).toContain('alter table public.agent_tasks enable row level security');
  });

  it('has the member own the row in every direction', () => {
    const byDirection = new Map<string, string>();

    for (const { name, block } of policies()) {
      const direction = / for (select|insert|update|delete)\b/.exec(block)?.[1];
      expect(direction, `policy "${name}" names no direction`).toBeDefined();
      byDirection.set(direction as string, block);
    }

    expect([...byDirection.keys()].sort()).toEqual(['delete', 'insert', 'select', 'update']);

    for (const [direction, block] of byDirection) {
      expect(block, `${direction} policy is not owner-scoped`).toContain(
        'user_id = (select auth.uid())'
      );
    }

    // An update could otherwise hand the task to another member: `using`
    // chooses the row, `with check` chooses what it may become.
    expect(byDirection.get('update')).toContain('with check ( user_id = (select auth.uid()) )');
  });

  it('has no admin door', () => {
    for (const { name, block } of policies()) {
      expect(block, `policy "${name}" is not limited to authenticated`).toContain(
        ' to authenticated '
      );
    }

    expect(sql).not.toMatch(/\bis_admin\b/);
  });

  it('deletes the rows with the account', () => {
    expect(tableBody).toContain('references auth.users (id) on delete cascade');
    // And not through a profile row's own cascade, which is a second hop that a
    // missing FK there would break silently.
    expect(tableBody).not.toContain('references public.users');
  });

  it('indexes the drain and the cascade', () => {
    expect(sql).toContain(
      "create index if not exists idx_agent_tasks_due on public.agent_tasks (next_run_at) where status = 'active'"
    );
    expect(sql).toContain(
      'create index if not exists idx_agent_tasks_user on public.agent_tasks (user_id, created_at desc)'
    );
  });

  it('grants the roles that reach it, and denies the one that must not', () => {
    expect(sql).toContain('revoke all on public.agent_tasks from anon, authenticated');
    expect(sql).toContain(
      'grant select, insert, update, delete on public.agent_tasks to authenticated'
    );
    expect(sql).toContain('grant all on public.agent_tasks to service_role');
  });

  it('keeps updated_at honest with the shared trigger', () => {
    expect(sql).toContain('create trigger trg_agent_tasks_updated_at');
    expect(sql).toContain('execute function public.update_updated_at()');
  });
});
