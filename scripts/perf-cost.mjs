import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Reads the two bounded cost series the 10x question needs, and prints them on
 * one surface (#2036, ADR-0235):
 *
 * ```bash
 * npm run perf:cost                              # last 7 days vs today
 * npm run perf:cost -- --query notifications     # one named query shape
 * npm run perf:cost -- --day-a 2026-11-22 --day-b 2026-11-29
 * ```
 *
 * The query table is a window between two stored days of the counter series
 * (`db_query_counters`), read through `db_query_cost_delta` - never the
 * cumulative `pg_stat_statements` row. The series stores every shape's counters
 * each night, so a shape that first appears today is reported as new instead of
 * disappearing, and a window that crossed a reset, a deallocation or a missing
 * snapshot says so instead of quoting a number nobody can trust. The origin
 * table comes from `origin_samples`, the sibling written hourly by
 * `origin-metrics.yml` (ADR-0226). Both are retention-bounded at 90 days and
 * both are service-role only, so this needs `SUPABASE_URL` and
 * `SUPABASE_SERVICE_ROLE_KEY`.
 */

/** The default comparison: a week ago against today, in UTC calendar days. */
export const DEFAULT_DAYS_BACK = 7;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A UTC calendar day in ISO form, or a clear error. */
export function parseDay(text) {
  const value = String(text ?? '').trim();
  const date = DAY.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(Number.NaN);
  // Date.parse rolls an impossible day (2026-02-30) forward instead of failing.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`a day must look like 2026-11-29 (got "${text}")`);
  }
  return value;
}

export function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Whole UTC days before or after a calendar day. */
export function shiftDay(day, days) {
  const date = new Date(`${parseDay(day)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The terminal table. Fixed widths keep it readable without a dependency. */
export function formatTable(headers, rows) {
  const body = rows.map((row) => row.map((cell) => String(cell)));
  const widths = headers.map((title, index) =>
    Math.max(title.length, ...body.map((row) => (row[index] ?? '').length))
  );
  const render = (row) =>
    row
      .map((value, index) =>
        index === 0 ? String(value).padEnd(widths[index]) : String(value).padStart(widths[index])
      )
      .join('  ')
      .trimEnd();
  return [
    render(headers),
    render(widths.map((width) => '-'.repeat(width))),
    ...body.map(render),
  ].join('\n');
}

const ms = (value) => (value === null || value === undefined ? '-' : Number(value).toFixed(2));

/** A reset clock or a deallocation breaks the comparison; withhold those rows. */
export function comparableDeltas(rows) {
  return rows.filter((row) => !row.reset_between);
}

/**
 * One row per query shape and lens, as the dashboard prints it. The window is
 * the question a 10x review asks, so `window calls` and `window mean ms` lead;
 * `delta ms` is the change in the shape's own average and says "new this
 * window" when there is no earlier mean to subtract.
 */
export function formatDeltaTable(rows) {
  return formatTable(
    [
      'query',
      'lens',
      'calls A',
      'calls B',
      'window calls',
      'window mean ms',
      'delta ms',
      'new?',
      'reset?',
    ],
    rows.map((row) => [
      row.query.replace(/\s+/g, ' ').slice(0, 48),
      row.lens,
      row.calls_a,
      row.calls_b,
      row.window_calls,
      ms(row.window_mean_ms),
      row.is_new ? 'new this window' : `${row.delta_ms > 0 ? '+' : ''}${ms(row.delta_ms)}`,
      row.is_new ? 'yes' : 'no',
      row.reset_between ? 'yes' : 'no',
    ])
  );
}

/** The origin half, printed directly under the query half. */
export function formatOriginTable(rows) {
  return formatTable(
    ['day', 'hour', 'window s', 'requests', 'rps', 'p50 ms', 'p95 ms', '5xx', 'memory MB'],
    rows.map((row) => [
      row.day,
      row.hour ?? '-',
      row.window_seconds,
      row.requests,
      Number(row.rps).toFixed(2),
      Number(row.p50_ms).toFixed(1),
      Number(row.p95_ms).toFixed(1),
      row.errors_5xx,
      row.memory_mb ?? '-',
    ])
  );
}

function loadEnvFile(path) {
  if (!path) return;
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`cannot read env file: ${path}`);
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trim().startsWith('#')) continue;
    const value = match[2].replace(/^['"]|['"]$/g, '');
    if (value && !process.env[match[1]]) process.env[match[1]] = value;
  }
}

function supabaseConfig(argv) {
  const at = argv.indexOf('--env');
  loadEnvFile(at === -1 ? null : argv[at + 1]);

  const base = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(
    /\/+$/,
    ''
  );
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!base || !key) {
    throw new Error(
      'need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment, in .env, or in --env <file>'
    );
  }
  return { base, key };
}

async function request(url, key, init) {
  const response = await fetch(url, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    throw new Error(`cost sample read failed (${response.status}): ${detail}`);
  }
  return response.json();
}

export async function fetchDelta(base, key, query, dayA, dayB) {
  return request(`${base}/rest/v1/rpc/db_query_cost_delta`, key, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_query: query, p_day_a: dayA, p_day_b: dayB }),
  });
}

export async function fetchOriginSamples(base, key, fromDay) {
  return request(
    `${base}/rest/v1/origin_samples?select=day,hour,window_seconds,requests,rps,p50_ms,p95_ms,errors_5xx,memory_mb` +
      `&day=gte.${encodeURIComponent(fromDay)}&order=day.asc,hour.asc,window_seconds.asc&limit=1000`,
    key
  );
}

function option(argv, name, fallback = null) {
  const at = argv.indexOf(name);
  return at === -1 || !argv[at + 1] ? fallback : argv[at + 1];
}

function daysBack(argv) {
  const raw = option(argv, '--days', String(DEFAULT_DAYS_BACK));
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 90) {
    throw new Error(`--days must be an integer from 1 to 90 (got "${raw}")`);
  }
  return value;
}

export async function main(argv) {
  const { base, key } = supabaseConfig(argv);
  const dayB = parseDay(option(argv, '--day-b', today()));
  const explicitA = option(argv, '--day-a');
  const dayA = parseDay(explicitA ?? shiftDay(dayB, -daysBack(argv)));
  const query = option(argv, '--query', '');

  const [delta, origin] = await Promise.all([
    fetchDelta(base, key, query, dayA, dayB),
    fetchOriginSamples(base, key, dayA),
  ]);

  // A reset or a deallocation means the two means are not the same counter.
  // Refuse those rows rather than quoting a number that reads as a comparison.
  const comparable = comparableDeltas(delta);
  const refused = delta.length - comparable.length;

  console.log(`query cost: ${dayA} vs ${dayB}${query ? `, matching "${query}"` : ''}`);
  if (comparable.length === 0) {
    console.log(
      delta.length === 0
        ? 'no stored samples for that shape and pair of days; run the nightly snapshot first.'
        : 'every comparison crossed a stats_reset, a deallocation or a missing snapshot; no window is reported.'
    );
  } else {
    console.log(formatDeltaTable(comparable));
  }
  console.log(`\norigin samples since ${dayA}`);
  console.log(
    origin.length === 0
      ? 'no origin samples yet; check that origin-metrics.yml writes with the service role.'
      : formatOriginTable(origin)
  );
  if (refused > 0) {
    console.log(
      `\n${refused} comparison(s) crossed a reset, a deallocation or a missing snapshot and were withheld.`
    );
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main(process.argv.slice(2)).catch((error) => {
    console.log(`perf-cost: ${error.message}`);
    process.exitCode = 1;
  });
}
