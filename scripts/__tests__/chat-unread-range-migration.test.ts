import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

/**
 * The Chats badge and the `/chats` list counted a thread's unread with a
 * correlated `count(*)` under a per-row policy call, so every read walked the
 * member's whole message history (#2393). The fix only works if three things
 * stay true: the count passes `last_read_at` to a bounded range, the SELECT
 * policy is a membership set rather than a function call per row, and both
 * reads use the one definition.
 *
 * Behaviour against a live database is not reachable here (there is no local
 * stack and CI does not run `supabase test db`), so this guard reads the
 * migration that holds each latest definition, the way the other migration
 * tests in this directory do.
 */

const migrationsDir = resolve(process.cwd(), 'supabase/migrations');
const migrationFiles = readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');

function read(file: string): string {
  return withoutComments(readFileSync(resolve(migrationsDir, file), 'utf8'));
}

/** The statement (not the whole file) that last matches, and where it lives. */
function latestStatement(pattern: RegExp, description: string): { file: string; sql: string } {
  let latest: { file: string; sql: string } | undefined;

  for (const file of migrationFiles) {
    const match = pattern.exec(read(file));
    if (match) latest = { file, sql: match[1] as string };
  }

  expect(latest, `no migration defines ${description}`).toBeDefined();
  return latest as { file: string; sql: string };
}

const functionBody = (name: string, args: string) =>
  new RegExp(
    `(create\\s+(?:or\\s+replace\\s+)?function\\s+${name.replace(/\./g, '\\.')}\\s*\\(\\s*${args}[\\s\\S]*?\\$\\$;)`,
    'i'
  );

describe('the chats unread read is a range (#2393)', () => {
  const helper = latestStatement(
    functionBody('public.chat_thread_unread', 'p_conversation_id\\s+uuid'),
    'public.chat_thread_unread'
  );

  it('counts one thread past the caller’s last read as an index range', () => {
    expect(helper.sql).toMatch(/security\s+definer/i);
    expect(helper.sql).toMatch(/set\s+search_path\s*=\s*'public'/i);
    expect(helper.sql).toMatch(/created_at\s*>\s*coalesce\s*\(\s*p_last_read_at/i);
    expect(helper.sql).not.toMatch(/last_read_at\s+is\s+null\s+or/i);
  });

  it('requires live membership, so a definer body cannot leave the member’s threads', () => {
    expect(helper.sql).toMatch(/p\.user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)/i);
    expect(helper.sql).toMatch(/p\.status\s*=\s*'active'/i);
    expect(helper.sql).toMatch(/c\.status\s*=\s*'active'/i);
  });

  it('is callable by a member and nobody else', () => {
    const file = read(helper.file);
    expect(file).toMatch(
      /revoke\s+all\s+on\s+function\s+public\.chat_thread_unread\(uuid, timestamptz\)\s+from\s+public,\s*anon/i
    );
    expect(file).toMatch(
      /grant\s+execute\s+on\s+function\s+public\.chat_thread_unread\(uuid, timestamptz\)\s+to\s+authenticated/i
    );
  });

  const totals = latestStatement(
    functionBody('public.chat_unread_totals', ''),
    'public.chat_unread_totals'
  );

  it('gives the badge the bounded count instead of a correlated walk', () => {
    expect(totals.sql).toMatch(/public\.chat_thread_unread\(/i);
    expect(totals.sql).not.toMatch(/private\.chat_is_participant/i);
    expect(totals.sql).not.toMatch(/from\s+public\.chat_messages\s+m/i);
  });

  const list = latestStatement(
    functionBody('public.list_chat_threads', ''),
    'public.list_chat_threads'
  );

  it('gives each list row the same count, so the badge and the row agree', () => {
    expect(list.sql).toMatch(/public\.chat_thread_unread\(\s*c\.id\s*,\s*me\.last_read_at\s*\)/i);
    expect(list.sql).not.toMatch(/private\.chat_is_participant/i);
  });
});

describe('the messages policy is one membership set, not a call per row (#2393)', () => {
  let policy: { file: string; sql: string } | undefined;

  for (const file of migrationFiles) {
    const match =
      /(create\s+policy\s+"Members read their messages"\s+on\s+public\.chat_messages[\s\S]*?;)/i.exec(
        read(file)
      );
    if (match) policy = { file, sql: match[1] as string };
  }

  it('admits the caller’s active conversations through a set computed once', () => {
    expect(policy, 'no migration defines the messages SELECT policy').toBeDefined();
    const body = (policy as { sql: string }).sql;

    expect(body).toMatch(/private\.chat_member_conversations\(\)/i);
    expect(body).toMatch(/conversation_id\s+in\s*\(/i);
    expect(body).not.toMatch(/private\.chat_is_participant/i);
  });

  it('keeps the same rule the helper applied: active member of an active thread', () => {
    const membership = latestStatement(
      functionBody('private.chat_member_conversations', ''),
      'private.chat_member_conversations'
    );

    expect(membership.sql).toMatch(/p\.user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)/i);
    expect(membership.sql).toMatch(/p\.status\s*=\s*'active'/i);
    expect(membership.sql).toMatch(/c\.status\s*=\s*'active'/i);
    expect(membership.sql).toMatch(/security\s+definer/i);
    expect(read(membership.file)).toMatch(
      /revoke\s+all\s+on\s+function\s+private\.chat_member_conversations\(\)\s+from\s+public,\s*anon/i
    );
    expect(read(membership.file)).toMatch(
      /grant\s+execute\s+on\s+function\s+private\.chat_member_conversations\(\)\s+to\s+authenticated/i
    );
  });
});
