import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #1936's database half is a migration, and there is no local Supabase stack
 * here. These assertions pin the shapes the Node and page halves depend on:
 * the cap the trigger enforces, the keyset the page reads, the generated key
 * the duplicate lookup uses, and the roll-off that keeps extraction bounded.
 * The behavioural assertions live in `supabase/tests/plan_cap_enforcement_test.sql`.
 */
const MIGRATION = resolve(process.cwd(), 'supabase/migrations/20270119000000_agent_memory_cap.sql');

const sql = readFileSync(MIGRATION, 'utf8')
  .replace(/--[^\n]*/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase();

describe('the memory cap migration (#1936)', () => {
  it('adds memory to the owned-item catalog at 50 / 500', () => {
    expect(sql).toContain("('memories', 'المحفوظات', 50, 500, 130)");
    expect(sql).toContain(
      "when 'memories' then select count(*)::integer into v_count from public.agent_memories"
    );
    expect(sql).toContain(
      'create trigger enforce_plan_cap before insert or update on public.agent_memories'
    );
  });

  it('answers a duplicate through the generated key, without listing the store', () => {
    expect(sql).toContain('add column if not exists fact_key text generated always as');
    expect(sql).toContain('create unique index uq_agent_memories_fact_key');
    expect(sql).toContain('and m.fact_key = private.agent_memory_fact_key(');
    expect(sql).not.toContain('from public.agent_memories m order by');
  });

  it('pages on (created_at, id) and returns the extra row the cursor needs', () => {
    expect(sql).toContain('(m.created_at, m.id) < (p_before, p_before_id)');
    expect(sql).toContain('order by m.created_at desc, m.id desc');
    expect(sql).toContain('limit least(greatest(coalesce(p_limit, 50), 1), 101)');
  });

  it('names the page function by the signature it creates', () => {
    // A comment, REVOKE or GRANT on a signature that does not exist aborts the
    // whole migration, leaving the merged file pending on production (#2025).
    for (const statement of [
      'comment on function',
      'revoke all on function',
      'grant execute on function',
    ]) {
      expect(sql, `${statement} must name the four-argument page`).toContain(
        `${statement} public.agent_memory_page(uuid, timestamptz, uuid, integer)`
      );
    }
  });

  it('rolls the oldest account and product facts, with their vectors', () => {
    expect(sql).toContain("and scope <> 'thread'");
    expect(sql).toContain('order by created_at asc, id asc');
    expect(sql).toContain('delete from public.agent_memory_embeddings_1024 e');
    expect(sql).toContain('set deleted_at = now()');
    expect(sql).toContain('auth.uid() is not null and auth.uid() <> p_user_id');
  });

  it('keeps the other owned-item branches when it replaces the count function', () => {
    for (const key of [
      'habits',
      'notes',
      'chat_groups',
      'mcp_connected_apps',
      'community_published',
    ]) {
      expect(sql, `the ${key} branch was lost`).toContain(`when '${key}' then`);
    }
  });
});
