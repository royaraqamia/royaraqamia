#!/usr/bin/env node
/**
 * Live row counts for the tables the backup verifies.
 *
 * The backup job takes one snapshot immediately before pg_dump and one
 * immediately after. The dump is valid when its own COPY counts fall inside
 * that window; a fixed in-code volume cannot survive a retention sweep, which
 * is exactly what broke the 2026-11-30 backup (#1700, #1817).
 *
 * The Management API's `run a query` endpoint takes a scoped access token, so
 * no database password is needed. The read-only endpoint is deliberately not
 * used: it runs as `supabase_read_only_user`, where RLS would hide rows that
 * pg_dump (running as the CLI's elevated login role) includes in the artifact.
 */
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DumpError, TRACKED_TABLES } from './backup-contract.mjs';

const API_ROOT = 'https://api.supabase.com/v1/projects';

/** Only a fixed, read-only statement may travel through the write-capable endpoint. */
const SELECT_ONLY = /^(?:select|with|values|table)\b/i;

function quoteTable(table) {
  if (!/^[A-Za-z_][\w$]*\.[A-Za-z_][\w$]*$/.test(table)) {
    throw new DumpError(`unsafe table name in the backup contract: ${table}`);
  }
  return table
    .split('.')
    .map((part) => `"${part}"`)
    .join('.');
}

export function sourceCountsSql(tables = TRACKED_TABLES) {
  const query = tables
    .map(
      (table) =>
        `select '${table.replace(/'/g, "''")}' as table_name, ` +
        `count(*)::bigint as row_count from ${quoteTable(table)}`
    )
    .join('\nunion all\n');
  if (!SELECT_ONLY.test(query) || query.includes(';')) {
    throw new DumpError('the source count query must be a single SELECT');
  }
  return query;
}

/** Accept the endpoint's array and the envelopes it may wrap the rows in. */
export function normalizeCounts(payload, tables = TRACKED_TABLES) {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.result)
        ? payload.result
        : null;
  if (!rows) throw new DumpError('the source count query did not return a row array');

  const counts = {};
  for (const row of rows) {
    const table = String(row?.table_name ?? '');
    if (!tables.includes(table)) continue;
    const value = Number(row?.row_count);
    if (!Number.isFinite(value)) throw new DumpError(`${table}: source returned no count`);
    counts[table] = value;
  }
  for (const table of tables) {
    if (!Number.isFinite(counts[table])) throw new DumpError(`${table}: absent from source counts`);
  }
  return counts;
}

export async function fetchSourceCounts({
  token,
  projectRef,
  fetchImpl = fetch,
  tables = TRACKED_TABLES,
}) {
  if (!token) throw new DumpError('SUPABASE_ACCESS_TOKEN is required');
  if (!projectRef) throw new DumpError('SUPABASE_PROJECT_REF is required');
  const query = sourceCountsSql(tables);
  const response = await fetchImpl(`${API_ROOT}/${projectRef}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, parameters: [], read_only: false }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new DumpError(
      `${response.status} ${response.statusText} — ${body.slice(0, 300).replace(/\s+/g, ' ')}`
    );
  }
  return normalizeCounts(await response.json(), tables);
}

function options(argv) {
  const result = { out: null, at: null, source: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') result.out = argv[++i];
    else if (argv[i] === '--at') result.at = argv[++i];
    else if (argv[i] === '--source') result.source = argv[++i];
    else throw new DumpError(`unknown argument: ${argv[i]}`);
  }
  if (!result.out) throw new DumpError('--out is required');
  if (result.at !== 'before' && result.at !== 'after') {
    throw new DumpError('--at must be before or after');
  }
  return result;
}

async function main() {
  let opts;
  try {
    opts = options(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  try {
    const counts = await fetchSourceCounts({
      token: process.env.SUPABASE_ACCESS_TOKEN,
      projectRef: process.env.SUPABASE_PROJECT_REF,
    });
    const stats = {
      createdAt: new Date().toISOString(),
      source: opts.source ?? 'unknown',
      at: opts.at,
      counts,
    };
    writeFileSync(opts.out, `${JSON.stringify(stats, null, 2)}\n`);
  } catch (error) {
    console.error(`Source row counts failed:\n${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url))) {
  main();
}
