import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { checkRuntimeBudget } from './perf-runtime-weight.mjs';

/**
 * Prices a `perf-runtime-weight.mjs --json` report against
 * `perf/runtime-weight.json` without failing the pipeline.
 *
 * The deployed origin is shared by every branch, so post-paint drift belongs in
 * the same scheduled alert as the document drift (#2071, #2156): a number the
 * branch did not cause must never block its pull request. The comparison uses
 * `checkRuntimeBudget` from the gate itself, so a ceiling means the same thing
 * in CI and in the daily audit.
 */

function readJson(path) {
  try {
    const buffer = readFileSync(path);
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    // `>` in PowerShell writes UTF-16LE with a BOM; the same drill locally must
    // parse exactly as the runner's UTF-8 redirect does.
    if (buffer[0] === 0xff && buffer[1] === 0xfe) {
      return JSON.parse(buffer.toString('utf16le').replace(/^\uFEFF/, ''));
    }
    if (buffer[0] === 0xfe && buffer[1] === 0xff) {
      const swapped = Buffer.from(buffer.subarray(2));
      swapped.swap16();
      return JSON.parse(swapped.toString('utf16le').replace(/^\uFEFF/, ''));
    }
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Could not read ${path}: ${error.message}`);
  }
}

function parseArgs(argv) {
  const args = {
    report: null,
    artifact: 'perf/runtime-weight.json',
    surfaces: 'perf/surfaces.json',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--json') {
      args.json = true;
      continue;
    }
    if (!['--report', '--artifact', '--surfaces', '--output', '--markdown'].includes(flag))
      continue;
    args[flag.slice(2)] = argv[index + 1];
    index += 1;
  }
  if (!args.report) throw new Error('--report <runtime-report.json> is required');
  return args;
}

/** Price every measured surface, then mark the ones the audit must report. */
export function summarizeRuntimeDrift(report, artifact, weightSamples = {}) {
  const rows = [];

  for (const result of report?.routes ?? []) {
    const verdict = checkRuntimeBudget(result, artifact, weightSamples);
    rows.push({
      route: result.route,
      coldKb: verdict.coldKb === null ? null : Number(verdict.coldKb.toFixed(3)),
      returningKb: verdict.returningKb === null ? null : Number(verdict.returningKb.toFixed(3)),
      ceiling: verdict.ceiling,
      actualKb: verdict.actualKb === null ? null : Number(verdict.actualKb.toFixed(3)),
      headroomKb:
        verdict.actualKb === null || verdict.ceiling === null
          ? null
          : Number((verdict.ceiling - verdict.actualKb).toFixed(3)),
      over: !verdict.ok,
    });
  }

  for (const failure of report?.failures ?? []) {
    rows.push({
      route: failure.route,
      coldKb: null,
      returningKb: null,
      ceiling: null,
      actualKb: null,
      headroomKb: null,
      over: true,
      error: failure.message,
    });
  }

  rows.sort((a, b) => a.route.localeCompare(b.route));
  const drift = rows.filter((row) => row.over).map((row) => row.route);
  return { origin: report?.origin ?? null, rows, drift, ok: drift.length === 0 };
}

function escapeCell(value) {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

function kb(value) {
  return value === null ? '-' : `${value.toFixed(1)} KB`;
}

/** The table that lands in the run summary and in the same drift issue. */
export function formatRuntimeMarkdown(summary) {
  const lines = [
    '| Route | Cold | Returning | Ceiling | Headroom | Verdict |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const row of summary.rows) {
    if (row.error) {
      lines.push(`| \`${row.route}\` | - | - | - | - | UNPRICED: ${escapeCell(row.error)} |`);
      continue;
    }
    const headroom =
      row.headroomKb === null
        ? '-'
        : `${row.headroomKb >= 0 ? '+' : ''}${row.headroomKb.toFixed(1)} KB`;
    lines.push(
      `| \`${row.route}\` | ${kb(row.coldKb)} | ${kb(row.returningKb)} | ` +
        `${row.ceiling === null ? '-' : String(row.ceiling)} | ${headroom} | ` +
        `${row.over ? 'OVER BUDGET' : 'OK'} |`
    );
  }
  return lines.join('\n');
}

export function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const report = readJson(args.report);
  const artifact = readJson(args.artifact);
  const weightSamples = readJson(args.surfaces)?.weightSamples ?? {};

  const summary = {
    generatedAt: new Date().toISOString(),
    ...summarizeRuntimeDrift(report, artifact, weightSamples),
  };
  const markdown = formatRuntimeMarkdown(summary);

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
    console.error(`perf-runtime-drift: ${error.message}`);
    process.exitCode = 1;
  }
}
