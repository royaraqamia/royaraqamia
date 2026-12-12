import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterAll, describe, expect, it } from 'vitest';

import { main, vetChanged } from '../check-migration-safety-pr.mjs';

const dirs = [];
const collect = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)) };
};

function migration(sql) {
  const dir = mkdtempSync(join(tmpdir(), 'safety-pr-'));
  dirs.push(dir);
  const file = join(dir, '20260101000000_change.sql');
  writeFileSync(file, sql);
  return file;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('vetChanged', () => {
  it('clears a change whose drops are routine or declared', () => {
    const { lines, log } = collect();
    const file = migration(`
      create unique index if not exists chat_agent_general_thread_idx on public.chat_conversations (created_by);
      -- @safety-replace: trg_chat_conversations_one_agent_thread -> chat_agent_general_thread_idx (ADR-0113)
      drop trigger if exists trg_chat_conversations_one_agent_thread on public.chat_conversations;
    `);

    expect(vetChanged([file], undefined, log)).toBe(0);
    expect(lines.join('\n')).toContain('declares a replacement');
  });

  it('fails a change with an undeclared drop and names the file', () => {
    const { lines, log } = collect();
    const file = migration('drop function if exists private.enforce_one_agent_thread();\n');

    expect(vetChanged([file], undefined, log)).toBe(1);
    expect(lines.join('\n')).toContain('20260101000000_change.sql: drops a function');
    expect(lines.join('\n')).toContain('@safety-replace:');
  });

  it('says when the diff has no migrations', () => {
    const { lines, log } = collect();

    expect(vetChanged([], undefined, log)).toBe(0);
    expect(lines.join('\n')).toContain('No migrations to vet');
  });

  it('fails a migration that is comments only', () => {
    const { lines, log } = collect();
    const stub = migration(`
      -- This migration was applied via Supabase Dashboard/CLI on another machine.
      -- The exact SQL is stored in Supabase's schema_migrations table.
      -- To regenerate locally, run: supabase db dump --schema-only
      -- This file exists to satisfy the GitHub Action's migration version check.
    `);

    expect(vetChanged([stub], undefined, log)).toBe(1);
    expect(lines.join('\n')).toContain('comments only');
    expect(lines.join('\n')).toContain('20260101000000_change.sql');
  });

  it('clears a migration with a comment header and real SQL', () => {
    const { lines, log } = collect();
    const file = migration(`
      -- Add the notifications table.
      -- @grant: notifications read by its owner.
      create table public.notifications (id uuid primary key);
      grant select on public.notifications to authenticated;
    `);

    expect(vetChanged([file], undefined, log)).toBe(0);
    expect(lines.join('\n')).toContain('declares a replacement');
  });
});

describe('main', () => {
  it('vets explicit files without contacting a project', () => {
    const { lines, log } = collect();
    const file = migration(`
      create unique index if not exists chat_agent_general_thread_idx on public.chat_conversations (created_by);
      -- @safety-replace: private.enforce_one_agent_thread() -> chat_agent_general_thread_idx (ADR-0113)
      drop function if exists private.enforce_one_agent_thread();
    `);

    expect(main([file], log)).toBe(0);
    expect(lines.join('\n')).toContain('declares a replacement');
  });
});
