#!/usr/bin/env node
/**
 * A bucket that lets `authenticated` INSERT into `storage.objects` is a public
 * write surface, so its bytes need a ceiling at the object (#2028). The ceiling
 * lives on `app_settings`; `private.storage_bucket_quotas` is the one row per
 * bucket that names the pair the trigger reads.
 *
 * This is the CI half of the boundary. The pgTAP test
 * `supabase/tests/storage_bucket_quota_test.sql` proves the refusal against a
 * live database, but that suite is local-only; this reads the migrations and
 * fails a pull request that adds a writable bucket without a ceiling row, or a
 * ceiling row that points at a setting nobody defines. It reads, never writes.
 *
 * Usage: npm run check:storage-quotas
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { statements } from './check-migration-safety.mjs';

export const MIGRATIONS_DIR = resolve(process.cwd(), 'supabase/migrations');

/** Migration SQL in version order, comments removed. */
export function readMigrations(dir = MIGRATIONS_DIR) {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => ({ file, sql: readFileSync(join(dir, file), 'utf8') }));
}

const POLICY_NAME = /(?:"([^"]+)"|([a-z_][\w]*))/i;
const INSERT_POLICY = new RegExp(
  `create\\s+policy\\s+${POLICY_NAME.source}\\s+on\\s+storage\\.objects\\s+for\\s+(?:insert|all)\\s+to\\s+(.+?)\\s+(?:using|with\\s+check)\\b`,
  'is'
);
const DROP_POLICY = new RegExp(
  `^drop\\s+policy\\s+(?:if\\s+exists\\s+)?${POLICY_NAME.source}\\s+on\\s+storage\\.objects`,
  'i'
);
const BUCKET_ID = /bucket_id\s*=\s*'([^']+)'/gi;
const QUOTA_VIEW = /create\s+or\s+replace\s+view\s+private\.storage_bucket_quotas\b/i;
const VIEW_BUCKET = /select\s+'([^']+)'::text\s+as\s+bucket_id/gi;
const VIEW_SETTING = /\bs\.([a-z][a-z0-9_]*_(?:member|project)_bytes)\b/gi;
const ADDED_SETTING = /add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z][a-z0-9_]*)\s+/gi;

/**
 * Buckets whose INSERT policy admits `authenticated` (or `public`, which
 * includes it), read from every migration rather than just the last one: a
 * policy added years ago is still in force until it is dropped.
 */
export function memberWritableBuckets(migrations) {
  // The repo's idiom is `drop policy if exists x; create policy x ...`, so a
  // name has to be carried forward in migration order; a dropped policy must
  // not keep a bucket on the list years after it was closed.
  const live = new Map();
  for (const { sql } of migrations) {
    for (const statement of statements(sql)) {
      const dropped = DROP_POLICY.exec(statement);
      if (dropped) {
        live.delete((dropped[1] ?? dropped[2]).toLowerCase());
        continue;
      }

      const policy = INSERT_POLICY.exec(statement);
      if (!policy) continue;
      const name = (policy[1] ?? policy[2]).toLowerCase();
      if (!/\b(?:authenticated|public)\b/i.test(policy[3])) {
        live.delete(name);
        continue;
      }
      live.set(
        name,
        [...statement.matchAll(BUCKET_ID)].map((match) => match[1])
      );
    }
  }
  return [...new Set([...live.values()].flat())].sort();
}

/** The newest definition of the quota registry, and the settings it reads. */
export function ceilingRows(migrations) {
  let latest;
  for (const { file, sql } of migrations) {
    for (const statement of statements(sql)) {
      if (!QUOTA_VIEW.test(statement)) continue;
      latest = { file, statement };
    }
  }
  if (!latest) return { file: null, buckets: [], settings: [] };

  return {
    file: latest.file,
    buckets: [...latest.statement.matchAll(VIEW_BUCKET)].map((match) => match[1]).sort(),
    settings: [
      ...new Set([...latest.statement.matchAll(VIEW_SETTING)].map((match) => match[1])),
    ].sort(),
  };
}

/** Every column any migration adds to `app_settings`. */
export function settingsColumns(migrations) {
  const columns = new Set();
  for (const { sql } of migrations) {
    for (const statement of statements(sql)) {
      if (!/alter\s+table\s+public\.app_settings\b/i.test(statement)) continue;
      for (const match of statement.matchAll(ADDED_SETTING)) columns.add(match[1]);
    }
  }
  return [...columns].sort();
}

/** Everything a reviewer needs to know about a gap, with no I/O. */
export function audit(migrations) {
  const writable = memberWritableBuckets(migrations);
  const rows = ceilingRows(migrations);
  const defined = settingsColumns(migrations);
  const covered = new Set(rows.buckets);

  return {
    writable,
    covered: rows.buckets,
    view: rows.file,
    uncapped: writable.filter((bucket) => !covered.has(bucket)),
    orphanRows: rows.buckets.filter((bucket) => !writable.includes(bucket)),
    undefinedSettings: rows.settings.filter((column) => !defined.includes(column)),
  };
}

export function main({ dir = MIGRATIONS_DIR, log = console.log } = {}) {
  const result = audit(readMigrations(dir));
  log(`writable buckets: ${result.writable.join(', ') || '(none)'}`);
  log(
    `ceiling rows:     ${result.covered.join(', ') || '(none)'} (${result.view ?? 'no view defined'})`
  );

  const problems = [];
  if (result.uncapped.length) {
    problems.push(`writable buckets without a ceiling row: ${result.uncapped.join(', ')}`);
  }
  if (result.undefinedSettings.length) {
    problems.push(`ceiling rows read undefined settings: ${result.undefinedSettings.join(', ')}`);
  }
  if (result.orphanRows.length) {
    problems.push(`ceiling rows for buckets nobody can write: ${result.orphanRows.join(', ')}`);
  }

  if (problems.length) {
    for (const problem of problems) log(`FAIL ${problem}`);
    return 1;
  }

  log('OK every writable bucket has a ceiling row backed by app_settings');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
