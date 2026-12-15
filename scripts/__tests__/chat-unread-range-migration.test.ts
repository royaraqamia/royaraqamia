import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

/**
 * The Chats badge and the `/chats` list counted a thread's unread with a
 * correlated `count(*)` under a per-row policy call (#2393), then called a
 * SECURITY DEFINER helper once per thread (#2547). The current shape is one
 * set-based LATERAL count over the caller's active participant rows and the
 * partial unread index, so neither read pays a parse/plan per thread.
 *
 * Behaviour against a live database is not reachable here (there is no local
 * stack and CI runs the pgTAP suite in `supabase/tests/`), so this guard reads
 * the migration that holds each latest definition, the way the other migration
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

const setBasedCount =
  /cross\s+join\s+lateral\s*\(\s*select\s+count\(\*\)::integer\s+as\s+unread[\s\S]*?where\s+m\.conversation_id\s*=\s*me\.conversation_id\s+and\s+m\.deleted_at\s+is\s+null\s+and\s+m\.created_at\s*>\s*coalesce\s*\(\s*me\.last_read_at/i;

const boundedLateralCount =
  /lateral\s*\(\s*select\s+count\(\*\)::integer\s+as\s+unread[\s\S]*?where\s+m\.conversation_id\s*=\s*(?:me\.conversation_id|c\.id)\s+and\s+m\.deleted_at\s+is\s+null\s+and\s+m\.created_at\s*>\s*coalesce\s*\(\s*me\.last_read_at,\s*'-infinity'::timestamptz\s*\)/i;

const oldWatermark = /me\.last_read_at\s+is\s+null\s+or\s+m\.created_at\s*>\s*me\.last_read_at/i;

const oldCorrelatedCount =
  /select\s+count\(\*\)::integer\s+from\s+public\.chat_messages\s+m\s+where\s+m\.conversation_id\s*=\s*(?:c\.id|me\.conversation_id)\s+and\s+m\.deleted_at\s+is\s+null\s+and\s+m\.sender_id\s+is\s+distinct\s+from\s+me\.user_id/i;

describe('the chats unread read is one set-based pass (#2547)', () => {
  const helper = latestStatement(
    functionBody('public.chat_unread_threads', ''),
    'public.chat_unread_threads'
  );

  it('counts every thread for the caller in one bounded query', () => {
    expect(helper.sql).toMatch(/language\s+sql/i);
    expect(helper.sql).toMatch(/stable/i);
    expect(helper.sql).toMatch(/security\s+definer/i);
    expect(helper.sql).toMatch(/set\s+search_path\s*=\s*'public'/i);
    expect(helper.sql).toMatch(setBasedCount);
    expect(helper.sql).toMatch(/me\.user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)/i);
    expect(helper.sql).toMatch(/me\.status\s*=\s*'active'/i);
    expect(helper.sql).toMatch(/c\.status\s*=\s*'active'/i);
    expect(helper.sql).toMatch(
      /m\.sender_id\s+is\s+distinct\s+from\s+\(\s*select\s+auth\.uid\(\)\s*\)/i
    );
  });

  it('is callable by a member and nobody else', () => {
    const file = read(helper.file);
    expect(file).toMatch(
      /revoke\s+all\s+on\s+function\s+public\.chat_unread_threads\(\)\s+from\s+public,\s*anon/i
    );
    expect(file).toMatch(
      /grant\s+execute\s+on\s+function\s+public\.chat_unread_threads\(\)\s+to\s+authenticated/i
    );
  });

  const totals = latestStatement(
    functionBody('public.chat_unread_totals', ''),
    'public.chat_unread_totals'
  );

  it('gives the badge the same set-based count with no per-thread helper call', () => {
    expect(totals.sql).not.toMatch(/public\.chat_thread_unread\(/i);
    expect(totals.sql).not.toMatch(/private\.chat_is_participant/i);
    expect(totals.sql).toMatch(setBasedCount);
    expect(totals.sql).toMatch(/security\s+definer/i);
    expect(totals.sql).toMatch(/set\s+search_path\s*=\s*'public'/i);
    expect(totals.sql).toMatch(/coalesce\s*\(\s*sum\(u\.unread\),\s*0\)::integer/i);
    expect(totals.sql).toMatch(
      /count\(\*\)\s+filter\s*\(\s*where\s+u\.unread\s*>\s*0\s*\)::integer/i
    );
  });

  const list = latestStatement(
    functionBody('public.list_chat_threads', ''),
    'public.list_chat_threads'
  );

  it('gives each list row the same count from one join to the set-based read', () => {
    expect(list.sql).not.toMatch(/public\.chat_thread_unread\(/i);
    expect(list.sql).not.toMatch(/private\.chat_is_participant/i);
    expect(list.sql).toMatch(
      /left\s+join\s+public\.chat_unread_threads\(\)\s+unread_counts\s+on\s+unread_counts\.conversation_id\s*=\s*c\.id/i
    );
    expect(list.sql).toMatch(/coalesce\s*\(\s*unread_counts\.unread,\s*0\s*\)/i);
  });

  it('retires the per-thread helper it replaces', () => {
    const file = migrationFiles
      .filter((entry) =>
        /drop\s+function\s+if\s+exists\s+public\.chat_thread_unread\s*\(/i.test(read(entry))
      )
      .at(-1);
    expect(file, 'no migration drops public.chat_thread_unread').toBeDefined();
    expect(readFileSync(resolve(migrationsDir, file!), 'utf8')).toMatch(
      /--\s*@safety-replace:\s*public\.chat_thread_unread\(uuid, timestamptz\)\s*->\s*public\.chat_unread_threads\(\)/i
    );
  });
});

describe('every public unread reader counts in the index range (#2550)', () => {
  const readers = [
    ['public.chat_unread_totals', ''],
    ['public.list_chat_threads', ''],
    ['public.get_chat_thread', 'p_conversation_id uuid'],
    ['public.list_archived_chat_threads', 'p_limit integer default 100'],
    ['public.chat_unread_count', ''],
  ] as const;

  for (const [name, args] of readers) {
    it(`${name} has no correlated chat_messages count`, () => {
      const { sql } = latestStatement(functionBody(name, args), name);

      expect(sql).not.toMatch(oldCorrelatedCount);
      expect(sql).not.toMatch(oldWatermark);
      if (name === 'public.list_chat_threads') {
        expect(sql).toMatch(/left\s+join\s+public\.chat_unread_threads\(\)/i);
      } else {
        expect(sql).toMatch(
          /m\.created_at\s*>\s*coalesce\s*\(\s*me\.last_read_at,\s*'-infinity'::timestamptz\s*\)/i
        );
      }
      expect(sql).toMatch(
        name === 'public.chat_unread_totals' ? /security\s+definer/i : /security\s+invoker/i
      );
      expect(sql).toMatch(/set\s+search_path\s*=\s*'public'/i);
    });
  }

  it('keeps the shared set-based helper', () => {
    const drops = migrationFiles.filter((entry) =>
      /drop\s+function\s+if\s+exists\s+public\.chat_unread_threads\s*\(/i.test(read(entry))
    );
    expect(drops).toEqual([]);
  });

  it('keeps the list on the shared set-based helper', () => {
    const list = latestStatement(
      functionBody('public.list_chat_threads', ''),
      'public.list_chat_threads'
    );
    expect(list.sql).toMatch(
      /left\s+join\s+public\.chat_unread_threads\(\)\s+unread_counts\s+on\s+unread_counts\.conversation_id\s*=\s*c\.id/i
    );
  });

  it('gives the thread header, archive list and legacy total one bounded lateral each', () => {
    for (const [name, args] of [
      ['public.get_chat_thread', 'p_conversation_id uuid'],
      ['public.list_archived_chat_threads', 'p_limit integer default 100'],
      ['public.chat_unread_count', ''],
    ] as const) {
      const { sql } = latestStatement(functionBody(name, args), name);
      expect(sql, name).toMatch(boundedLateralCount);
    }
  });

  it('keeps execute off anon and public on the three readers #2550 replaces', () => {
    for (const [name, args, signature] of [
      ['public.get_chat_thread', 'p_conversation_id uuid', 'public.get_chat_thread(uuid)'],
      [
        'public.list_archived_chat_threads',
        'p_limit integer default 100',
        'public.list_archived_chat_threads(integer)',
      ],
      ['public.chat_unread_count', '', 'public.chat_unread_count()'],
    ] as const) {
      const { file } = latestStatement(functionBody(name, args), name);
      const escaped = signature.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(read(file), signature).toMatch(
        new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${escaped}\\s+from\\s+public,\\s*anon`, 'i')
      );
      expect(read(file), signature).toMatch(
        new RegExp(`grant\\s+execute\\s+on\\s+function\\s+${escaped}\\s+to\\s+authenticated`, 'i')
      );
    }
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
