import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

const MIGRATION = resolve(
  process.cwd(),
  'supabase/migrations/20270203000000_comment_staff_removal.sql'
);
const sql = readFileSync(MIGRATION, 'utf8');
const code = sql.replace(/--[^\n]*/g, ' ');

describe('comment staff removal migration', () => {
  it('keeps the report id on the tombstone', () => {
    expect(code).toMatch(/add column if not exists deleted_report_id uuid/i);
    expect(code).toMatch(/references public\.post_comment_reports \(id\)/i);
    expect(code).toMatch(/deleted_report_id = p_report_id/i);
    expect(code).toMatch(/'staff'/i);
  });

  it('checks the email allowlist for the acting admin, not the derived flag', () => {
    expect(code).toMatch(/function private\.comment_removal_actor_is_admin\(p_actor_id uuid\)/i);
    expect(code).toMatch(/unnest\(s\.admin_emails\)/i);
    expect(code).toMatch(/lower\(allowed\) = lower\(u\.email\)/i);
    expect(code).not.toMatch(/is_admin\s*=\s*true/i);
  });

  it('allows staff only through an open report on that exact comment', () => {
    expect(code).toMatch(/private\.comment_removal_actor_is_admin\(p_actor_id\)/i);
    expect(code).toMatch(/r\.comment_id = c\.id and r\.status = 'open'/i);
    expect(code).toMatch(/p_report_id is not null/i);
  });

  it('drops the two-argument shape and reviews the report in the same write', () => {
    const drop = code.indexOf('drop function if exists public.post_comment_delete(uuid, uuid)');
    const create = code.indexOf('create or replace function public.post_comment_delete(');
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(drop);
    expect(code).toMatch(/p_report_id uuid default null/i);
    expect(code).toMatch(/set status = 'reviewed'/i);
  });

  it('keeps the delete function service-role only', () => {
    expect(code).toMatch(
      /revoke\s+all\s+on\s+function\s+public\.post_comment_delete\s*\(\s*uuid\s*,\s*uuid\s*,\s*uuid\s*\)\s+from\s+public\s*,\s*anon\s*,\s*authenticated/i
    );
    expect(code).toMatch(
      /grant\s+execute\s+on\s+function\s+public\.post_comment_delete\s*\(\s*uuid\s*,\s*uuid\s*,\s*uuid\s*\)\s+to\s+service_role/i
    );
  });
});
