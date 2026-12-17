import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

import {
  audit,
  ceilingRows,
  memberWritableBuckets,
  readMigrations,
  settingsColumns,
} from '../check-storage-quotas.mjs';

/**
 * The pgTAP suite (`supabase/tests/storage_bucket_quota_test.sql`) proves a
 * direct INSERT past each ceiling is refused, but only on a local stack. These
 * are the CI-visible half: a new bucket that lets `authenticated` write must
 * ship with a ceiling row, and the general trigger must keep the sentences the
 * services map and the lock that serialises the project sum (#2028).
 */

const migrationsDir = resolve(process.cwd(), 'supabase/migrations');
const migrations = readMigrations(migrationsDir);
const files = readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');

function latestFunction(name: string): { file: string; sql: string; body: string } {
  let latest: { file: string; sql: string; body: string } | undefined;

  for (const file of files) {
    const sql = withoutComments(readFileSync(resolve(migrationsDir, file), 'utf8'));
    const definition = new RegExp(
      `create\\s+or\\s+replace\\s+function\\s+private\\.${name}\\s*\\(\\s*\\)`,
      'i'
    ).exec(sql);
    if (!definition) continue;

    // The same migration can carry a `do $$ ... $$` block before the function.
    // Read the body that follows this definition, not the first pair of dollars.
    const body = /\$\$([\s\S]*?)\$\$/.exec(sql.slice(definition.index))?.[1];
    expect(body, `${file}: no $$ body after the definition`).toBeDefined();
    latest = { file, sql, body: body as string };
  }

  expect(latest, `no migration defines private.${name}`).toBeDefined();
  return latest as { file: string; sql: string; body: string };
}

describe('check:storage-quotas', () => {
  it('the tree has a ceiling row for every bucket the product writes', () => {
    const result = audit(migrations);

    // Since #2357 avatars and post images are written only by a service-role
    // repository; chat attachments keep the member INSERT policy.
    expect(result.writable.sort()).toEqual(['chat-attachments']);
    expect(result.serverWritten.sort()).toEqual(['avatars', 'post-images']);
    expect(result.uncapped).toEqual([]);
    expect(result.leaked).toEqual([]);
    expect(result.undefinedSettings).toEqual([]);
    expect(result.orphanRows).toEqual([]);
  });

  it('fails a server-written bucket that regains a member INSERT policy', () => {
    const extra = [
      {
        file: '20990101000000_reopen_avatars.sql',
        sql: `create policy "Members upload avatars again" on storage.objects for insert
              to authenticated with check (bucket_id = 'avatars'
                  and (storage.foldername(name))[1] = auth.uid()::text);`,
      },
    ];
    expect(audit([...migrations, ...extra]).leaked).toEqual(['avatars']);
  });

  it('finds a newly writable bucket that ships without a ceiling', () => {
    const extra = [
      {
        file: '20990101000000_new_bucket.sql',
        sql: `create policy "Members upload files" on storage.objects for insert
              to authenticated with check (bucket_id = 'files');`,
      },
    ];
    expect(audit([...migrations, ...extra]).uncapped).toEqual(['files']);
  });

  it('forgets a policy that a later migration dropped', () => {
    const extra = [
      {
        file: '20990101000000_new_bucket.sql',
        sql: `create policy "Members upload files" on storage.objects for insert
              to authenticated with check (bucket_id = 'files');`,
      },
      {
        file: '20990102000000_close_bucket.sql',
        sql: 'drop policy if exists "Members upload files" on storage.objects;',
      },
    ];
    expect(memberWritableBuckets([...migrations, ...extra])).toEqual(['chat-attachments']);
  });

  it('keeps a ceiling row for a bucket that is now written only by the server', () => {
    const extra = [
      {
        file: '20990102000000_narrow_view.sql',
        sql: `create or replace view private.storage_bucket_quotas as
              select 'chat-attachments'::text as bucket_id,
                     s.chat_attachment_member_bytes as member_bytes,
                     s.chat_attachment_project_bytes as project_bytes
                from public.app_settings s where s.id;`,
      },
    ];
    expect(audit([...migrations, ...extra]).uncapped).toEqual(['avatars', 'post-images']);
  });

  it('reports a ceiling row left behind when its bucket stops being written', () => {
    const extra = [
      {
        file: '20990103000000_close_chat.sql',
        sql: 'drop policy if exists "Members upload chat attachments" on storage.objects;',
      },
    ];
    expect(audit([...migrations, ...extra]).orphanRows).toEqual(['chat-attachments']);
  });

  it('finds a ceiling row that reads a setting nobody defines', () => {
    const extra = [
      {
        file: '20990102000000_bad_view.sql',
        sql: `create or replace view private.storage_bucket_quotas as
              select 'avatars'::text as bucket_id,
                     s.images_member_bytes as member_bytes,
                     s.avatar_project_bytes as project_bytes
                from public.app_settings s where s.id;`,
      },
    ];
    expect(audit([...migrations, ...extra]).undefinedSettings).toEqual(['images_member_bytes']);
  });

  it('recognises public (not just authenticated) INSERT grants', () => {
    const policy = [
      {
        file: '20990103000000_public_bucket.sql',
        sql: `create policy "Anyone uploads" on storage.objects for insert
              to public with check (bucket_id = 'uploads');`,
      },
    ];
    expect(memberWritableBuckets(policy)).toEqual(['uploads']);
  });

  it('reads the view and the settings from the migrations, not a copy', () => {
    const rows = ceilingRows(migrations);
    expect(rows.buckets).toEqual(['avatars', 'chat-attachments', 'post-images']);
    expect(rows.settings).toEqual(
      expect.arrayContaining([
        'avatar_member_bytes',
        'chat_attachment_member_bytes',
        'post_image_member_bytes',
      ])
    );
    expect(settingsColumns(migrations)).toEqual(
      expect.arrayContaining(['avatar_project_bytes', 'post_image_project_bytes'])
    );
  });
});

describe('private.enforce_storage_quota', () => {
  const fn = latestFunction('enforce_storage_quota');

  it('is a closed SECURITY DEFINER function on storage.objects', () => {
    expect(fn.sql).toMatch(/security\s+definer/i);
    expect(fn.sql).toMatch(/set\s+search_path\s*=\s*'public'/i);
    expect(fn.sql).toMatch(
      /revoke\s+all\s+on\s+function\s+private\.enforce_storage_quota\s*\(\s*\)\s+from\s+public\s*,\s*anon\s*,\s*authenticated/i
    );
    expect(fn.sql).toMatch(
      /after\s+insert\s+or\s+update\s+of\s+metadata\s+or\s+delete\s+on\s+storage\.objects/i
    );
  });

  it('keeps the errcode and the sentences the services map', () => {
    expect(fn.body).toContain("errcode = '53400'");
    for (const sentence of [
      'post image member storage is full',
      'post image project storage is full',
      'avatar member storage is full',
      'avatar project storage is full',
      'chat attachment member storage is full',
      'chat attachment project storage is full',
    ]) {
      expect(fn.body).toContain(sentence);
    }
  });

  it('mutates maintained counters instead of locking the bucket and summing rows', () => {
    expect(fn.body).not.toMatch(/pg_advisory_xact_lock/i);
    expect(fn.body).not.toMatch(/\bsum\s*\(/i);
    expect(fn.body).not.toMatch(/from\s+storage\.objects\s+o/i);
    expect(fn.body).toMatch(/bump_storage_bucket_usage/i);
    expect(fn.body).toMatch(/storage_bucket_usage/i);
    expect(fn.sql).toMatch(/create table if not exists public\.storage_bucket_usage/i);
    expect(fn.sql).toMatch(/reconcile_storage_quotas/i);
    expect(fn.sql).toMatch(/rebuild_storage_usage_counters/i);
  });

  it('measures the stored size and counts objects, not app rows', () => {
    expect(fn.body).toMatch(/metadata\s*->>\s*'size'/);
    expect(fn.body).not.toMatch(/from\s+public\.chat_attachments/i);
    expect(fn.body).not.toMatch(/new\.bucket_id\s*<>/);
  });

  it('keeps Storage deletion and metadata replay idempotent', () => {
    expect(fn.sql).toMatch(
      /after\s+insert\s+or\s+update\s+of\s+metadata\s+or\s+delete\s+on\s+storage\.objects/i
    );
    expect(fn.body).toMatch(/v_delta\s*:=\s*v_new_bytes\s*-\s*v_old_bytes/i);
    expect(fn.body).toMatch(/if\s+v_delta\s*=\s*0\s+then\s+return\s+new/i);
  });

  it('attributes chat bytes to the uploader, not the conversation folder', () => {
    expect(fn.body).toMatch(/new\.bucket_id\s*=\s*'chat-attachments'\s+then\s+new\.owner::text/i);
  });
});
