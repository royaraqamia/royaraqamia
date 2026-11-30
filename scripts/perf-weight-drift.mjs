import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { checkBudget, normalizeRoute } from './perf-baseline.mjs';

/**
 * Turns a `perf-baseline.mjs --live --json` report into a priced, durable
 * audit record. It never fails a pipeline: the live origin is shared by every
 * branch, so a breach there is a finding for the scheduled audit to file, not
 * a verdict on the pull request being built (issue #2071).
 *
 * The budget comparison is the same `checkBudget` the static gate uses, so a
 * number in the audit issue means exactly what the same number means in
 * `perf:check`. Routes that redirect are priced against the document served.
 */

function readJson(path) {
  try {
    const buffer = readFileSync(path);
    // CI writes UTF-8, but PowerShell's `>` writes UTF-16LE with a BOM when a
    // developer takes the same drill locally. Both spellings are the same JSON.
    let source = buffer.toString('utf8').replace(/^\uFEFF/, '');
    if (buffer[0] === 0xff && buffer[1] === 0xfe) {
      source = buffer.toString('utf16le').replace(/^\uFEFF/, '');
    } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
      const swapped = Buffer.from(buffer.subarray(2));
      swapped.swap16();
      source = swapped.toString('utf16le');
    }
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`Could not read ${path}: ${error.message}`);
  }
}

function parseArgs(argv) {
  const args = {
    report: null,
    budget: 'perf/budget.json',
    surfaces: 'perf/surfaces.json',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--json') {
      args.json = true;
      continue;
    }
    if (!['--report', '--budget', '--surfaces', '--output', '--markdown'].includes(flag)) continue;
    args[flag.slice(2)] = argv[index + 1];
    index += 1;
  }
  if (!args.report) throw new Error('--report <live-baseline.json> is required');
  return args;
}

/** Price every measured route, then mark the ones the audit must report. */
export function summarizeDrift(report, budget, weightSamples = {}) {
  const rows = [];

  for (const entry of report?.routes ?? []) {
    const route = normalizeRoute(entry.route);
    const priced = normalizeRoute(entry.budgetRoute ?? route);
    const verdict = checkBudget(entry.summary, budget, priced, weightSamples);
    const js = verdict.checked.find(({ metric }) => metric === 'jsGzipKb') ?? null;
    rows.push({
      route,
      surface: entry.surface ?? null,
      priced,
      jsGzipKb: js ? Number(js.actualKb.toFixed(3)) : null,
      budgetKb: js ? js.budgetKb : null,
      headroomKb: js ? Number((js.budgetKb - js.actualKb).toFixed(3)) : null,
      over: !verdict.ok,
      violations: verdict.violations.map(({ metric, actualKb, budgetKb }) => ({
        metric,
        actualKb: Number(actualKb.toFixed(3)),
        budgetKb,
      })),
    });
  }

  for (const failure of report?.failures ?? []) {
    rows.push({
      route: normalizeRoute(failure.route),
      surface: failure.surface ?? null,
      priced: null,
      jsGzipKb: null,
      budgetKb: null,
      headroomKb: null,
      over: true,
      violations: [],
      error: failure.message,
    });
  }

  rows.sort((a, b) => a.route.localeCompare(b.route));
  const drift = rows.filter((row) => row.over).map((row) => row.route);
  return { origin: report?.origin ?? null, rows, drift, ok: drift.length === 0 };
}

/** An origin error is untrusted text: a pipe or backslash must not break the table. */
function escapeCell(value) {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

/** The table that lands in the run summary and in the drift issue body. */
export function formatMarkdown(summary) {
  const lines = [
    '| Route | JS gzip | Ceiling | Headroom | Verdict |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const row of summary.rows) {
    const name =
      row.priced && row.priced !== row.route ? `${row.route} -> ${row.priced}` : row.route;
    if (row.error) {
      lines.push(`| \`${name}\` | - | - | - | UNPRICED: ${escapeCell(row.error)} |`);
      continue;
    }
    const js = row.jsGzipKb === null ? '-' : `${row.jsGzipKb.toFixed(1)} KB`;
    const ceiling = row.budgetKb === null ? '-' : String(row.budgetKb);
    const headroom =
      row.headroomKb === null
        ? '-'
        : `${row.headroomKb >= 0 ? '+' : ''}${row.headroomKb.toFixed(1)} KB`;
    const verdict =
      row.violations.length > 0
        ? row.violations
            .map(({ metric, actualKb, budgetKb }) => `${metric} ${actualKb.toFixed(1)}/${budgetKb}`)
            .join(', ')
        : row.over
          ? 'OVER BUDGET'
          : 'OK';
    lines.push(`| \`${name}\` | ${js} | ${ceiling} | ${headroom} | ${verdict} |`);
  }

  return lines.join('\n');
}

export function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const report = readJson(args.report);
  const budget = readJson(args.budget);
  const weightSamples = readJson(args.surfaces)?.weightSamples ?? {};

  const summary = {
    generatedAt: new Date().toISOString(),
    ...summarizeDrift(report, budget, weightSamples),
  };
  const markdown = formatMarkdown(summary);

  if (args.output) writeFileSync(args.output, `${JSON.stringify(summary, null, 2)}\n`);
  if (args.markdown) writeFileSync(args.markdown, `${markdown}\n`);
  console.log(args.json ? JSON.stringify(summary, null, 2) : markdown);
  return summary;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  try {
    run();
  } catch (error) {
    console.error(`perf-weight-drift: ${error.message}`);
    process.exitCode = 1;
  }
}
