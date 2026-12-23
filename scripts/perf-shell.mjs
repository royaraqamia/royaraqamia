#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The installed shell's launch gate (#1639).
 *
 * `perf:paint` drives the web surfaces from Playwright; it cannot reach the
 * WebView the app actually ships, and its CI runner has no device. This runner
 * reads the `RoyLaunch` lines the document activity writes on the reference phone and
 * reduces them to the same `boot → content` number the field beacon reports.
 * The `shell` row in `perf/paint-budget.json` is its ceiling.
 *
 * The marks are written by two halves: the document callbacks in `MainActivity`
 * and the page's own User Timing, forwarded over `RoyShellPerf`. `boot` is the
 * page's `performance.timeOrigin`, so subtracting it from `content` removes the
 * process fork and the document fetch that the field number also excludes.
 *
 * ```bash
 * npm run perf:shell                              # 10 cold launches on the device
 * npm run perf:shell -- --runs 5 --device <serial>
 * npm run perf:shell -- --file captured.logcat    # reduce an earlier capture
 * ```
 */
export const LAUNCH_TAG = 'RoyLaunch';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_ID = 'com.royaraqamia.app';
const ACTIVITY = `${PACKAGE_ID}/.shell.ShellActivity`;
const DEFAULT_ROUTE = 'https://royaraqamia.com/?tab=/habitflow';
const LINE = /^\d\d-\d\d\s+\S+\s+(\d+)\s+\d+\s+D RoyLaunch:\s*(.+?) at (\d+)ms/;

/** Nearest-rank percentile, the same rule `perf-field.mjs` uses. */
export function percentile(values, p = 0.75) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(p * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/**
 * One launch per PID. A launch counts only when the page reported both `boot`
 * and `content`; a document that never painted owned rows is not a sample.
 */
export function parseLog(text) {
  const byPid = new Map();
  for (const line of text.split(/\r?\n/)) {
    const found = LINE.exec(line);
    if (!found) continue;
    const [, pid, moment, ms] = found;
    const launch = byPid.get(pid) ?? {};
    if (launch[moment] === undefined) launch[moment] = Number(ms);
    byPid.set(pid, launch);
  }
  return [...byPid.values()]
    .filter((launch) => launch['boot mark'] !== undefined && launch['content mark'] !== undefined)
    .map((launch) => {
      const boot = launch['boot mark'];
      const committed = launch['page committed'];
      return {
        /**
         * The three spans the launch budget is divided by (ADR-0275): the
         * process before the document exists, the document to its first
         * committed frame, and the page after that frame to the owned rows.
         */
        processMs: boot,
        documentMs: committed === undefined ? null : committed - boot,
        afterCommitMs: committed === undefined ? null : launch['content mark'] - committed,
        shellMs: launch['shell mark'] - boot,
        contentMs: launch['content mark'] - boot,
        forkToContentMs: launch['content mark'],
      };
    })
    .filter(
      (launch) =>
        launch.contentMs >= 0 &&
        launch.shellMs >= 0 &&
        (launch.documentMs === null || launch.documentMs >= 0) &&
        (launch.afterCommitMs === null || launch.afterCommitMs >= 0)
    );
}

export function summarize(launches) {
  const present = (values) => values.filter((value) => value !== null);
  return {
    n: launches.length,
    processP75: percentile(launches.map((launch) => launch.processMs)),
    documentP75: percentile(present(launches.map((launch) => launch.documentMs))),
    afterCommitP75: percentile(present(launches.map((launch) => launch.afterCommitMs))),
    shellP75: percentile(launches.map((launch) => launch.shellMs)),
    contentP75: percentile(launches.map((launch) => launch.contentMs)),
  };
}

function adb(args, device) {
  return spawnSync('adb', [...(device ? ['-s', device] : []), ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

function capture(device, route) {
  const chunks = [];
  for (let run = 1; run <= capture.runs; run += 1) {
    adb(['logcat', '-c'], device);
    adb(['shell', 'am', 'force-stop', PACKAGE_ID], device);
    const start = adb(['shell', 'am', 'start', '-S', '-W', '-d', route, ACTIVITY], device);
    if (start.status !== 0)
      throw new Error(`launch ${run} failed: ${start.stderr || start.stdout}`);
    // A bounded wait that needs no platform-specific sleep command.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
    chunks.push(adb(['logcat', '-d', '-s', `${LAUNCH_TAG}:D`], device).stdout);
  }
  return chunks.join('\n');
}

function shellBudget() {
  const budget = JSON.parse(readFileSync(join(ROOT, 'perf', 'paint-budget.json'), 'utf8'));
  const row = budget.surfaces.find((surface) => surface.platform === 'shell');
  if (!row) throw new Error('perf/paint-budget.json has no shell row');
  if (!row.spans) throw new Error('perf/paint-budget.json shell row has no spans');
  return { ceiling: row.ceiling, spans: row.spans };
}

function cell(value) {
  return value === null || value === undefined ? '—' : `${value} ms`;
}

function main(argv) {
  const flag = (name, fallback = null) => {
    const index = argv.indexOf(name);
    return index === -1 ? fallback : argv[index + 1];
  };
  const file = flag('--file');
  const device = flag('--device');
  const route = flag('--route', DEFAULT_ROUTE);
  const runs = Number(flag('--runs', '10'));
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) {
    throw new Error('--runs takes a whole number from 1 to 20');
  }

  const text = file
    ? readFileSync(file, 'utf8')
    : (() => {
        capture.runs = runs;
        return capture(device, route);
      })();
  const launches = parseLog(text);
  const summary = summarize(launches);
  const { ceiling, spans } = shellBudget();

  console.log('launches  process p75  document p75  after-commit p75  shell p75  content p75');
  console.log(
    `${String(summary.n).padStart(8)}  ${cell(summary.processP75).padStart(11)}  ` +
      `${cell(summary.documentP75).padStart(12)}  ${cell(summary.afterCommitP75).padStart(16)}  ` +
      `${cell(summary.shellP75).padStart(9)}  ${cell(summary.contentP75).padStart(11)}`
  );
  if (summary.n === 0) {
    console.log('perf:shell: no launch reported both marks; sign in to a surface with owned rows.');
    return 1;
  }

  // The three spans are the gate (ADR-0275): each is one owner's cost, and a
  // breach names who has to act. The total is reported against the design
  // target so the gap stays visible, but it is not a line any WebView shell can
  // pass on its own — 0.8 s of it happens before the document exists.
  const breaches = [
    ['process', summary.processP75, spans.process.p75],
    ['document', summary.documentP75, spans.document.p75],
    ['after-commit', summary.afterCommitP75, spans.afterCommit.p75],
  ].filter(([, measured, limit]) => measured !== null && measured > limit);

  console.log(
    `perf:shell: cold open → content ${summary.contentP75} ms ` +
      `(design target ${ceiling.cold} ms, reported not gated)`
  );

  if (breaches.length > 0) {
    for (const [name, measured, limit] of breaches) {
      console.log(`perf:shell: FAIL — ${name} p75 ${measured} ms > ${limit} ms`);
    }
    return 1;
  }
  console.log('perf:shell: PASS');
  return 0;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.log(`perf:shell: ${error.message}`);
    process.exitCode = 1;
  }
}
