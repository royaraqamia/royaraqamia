import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #1447 / ADR-0184 decision 3: a scheduled run writes the same turn row a
 * watched question does, marked so the console can tell them apart. There is no
 * local Supabase stack here, so the migration is the production path and these
 * assertions read it.
 */
const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270125000000_agent_turn_run_origin.sql'),
  'utf8'
);
const flat = SQL.replace(/--[^\n]*/g, ' ')
  .replace(/\s+/g, ' ')
  .toLowerCase();

describe('the run-origin turn column', () => {
  it('marks every turn as a member question or a run', () => {
    expect(flat).toContain("add column if not exists origin text not null default 'member'");
    expect(flat).toContain("constraint agent_turns_origin check (origin in ('member', 'run'))");
    expect(flat).toContain('create index if not exists idx_agent_turns_origin');
    expect(flat).toContain("where origin = 'run'");
  });

  it('keeps a run out of the member queue but still readable on its own', () => {
    expect(flat).toContain('create unique index agent_turns_one_open_per_thread');
    expect(flat).toContain(
      "where state in ('queued', 'running') and coalesce(origin, 'member') = 'member'"
    );
  });
});
