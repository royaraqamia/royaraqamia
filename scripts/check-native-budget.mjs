#!/usr/bin/env node
/**
 * `npm run check:native-budget` — the app target's asset budget (#2503).
 *
 * `app-native/budget.json` records the raw and gzip size of `capacitor-web/**`
 * as the one ceiling the target may not grow past. A bundle that grows without
 * a recorded reason is the APK growing on a phone with a metered connection, so
 * growth fails the build and a deliberate change is `--update` followed by a
 * review of the diff.
 *
 * Run `npm run native:budget` to move the ceiling.
 */

import { gzipSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// `npm run` resolves the repository root; the unit tests import this module
// from the same root, so a relative `import.meta.url` would not survive jsdom.
const ROOT = process.cwd();
const WEB_DIR = path.join(ROOT, 'capacitor-web');
const BUDGET_FILE = path.join(ROOT, 'app-native', 'budget.json');

function filesUnder(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...filesUnder(full, base));
    else files.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return files;
}

/** What the build produced: file count, raw bytes and gzip bytes. */
export function measure(webDir = WEB_DIR) {
  let rawBytes = 0;
  let gzipBytes = 0;
  const files = filesUnder(webDir);
  for (const file of files) {
    const content = readFileSync(path.join(webDir, file));
    rawBytes += content.length;
    gzipBytes += gzipSync(content, { level: 9 }).length;
  }
  files.sort();
  return { files: files.length, rawBytes, gzipBytes };
}

/** The ceiling the recorded budget sets, and every way the build exceeds it. */
export function compare(measured, budget) {
  const problems = [];
  for (const key of ['rawBytes', 'gzipBytes']) {
    const ceiling = budget[key];
    if (typeof ceiling !== 'number') {
      problems.push(`budget.json records no ${key}`);
      continue;
    }
    if (measured[key] > ceiling) {
      problems.push(
        `${key} grew past the ceiling: ${measured[key]} > ${ceiling} (+${measured[key] - ceiling})`
      );
    }
  }
  return problems;
}

function main() {
  const update = process.argv.includes('--update');
  if (!existsSync(WEB_DIR)) {
    console.error('native budget: capacitor-web/ does not exist; run npm run native:build first');
    process.exit(1);
  }

  const measured = measure();
  if (update) {
    writeFileSync(
      BUDGET_FILE,
      `${JSON.stringify(
        {
          ...measured,
          why: 'The ceiling npm run check:native-budget enforces. Raising it is a deliberate change with a reason in the pull request.',
        },
        null,
        2
      )}\n`
    );
    console.log(
      `native budget: recorded ${measured.files} files, ${measured.rawBytes} raw, ${measured.gzipBytes} gzip`
    );
    return;
  }

  const budget = JSON.parse(readFileSync(BUDGET_FILE, 'utf8'));
  const problems = compare(measured, budget);
  if (problems.length > 0) {
    console.error('native budget: the app target outgrew its recorded ceiling');
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('  Raise it deliberately: npm run native:budget');
    process.exit(1);
  }

  console.log(
    `native budget: ${measured.rawBytes} raw / ${budget.rawBytes} ceiling, ${measured.gzipBytes} gzip / ${budget.gzipBytes} ceiling`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
