#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The offline E2E suite's membership lives in one place: `e2e/offline-suite.json`.
 *
 * Each wired spec names the `*_E2E` flag it reads and the source globs it
 * exercises; every other spec under `e2e/` is listed in `excluded` with the
 * reason it is not part of this job. This gate keeps the three hand-maintained
 * lists in `.github/workflows/e2e-offline.yml` (the `paths:` filter, the env
 * block, and the Playwright invocation) honest against that manifest:
 *
 * - a spec in neither `specs` nor `excluded` fails;
 * - a workflow `paths:` entry matching no tracked file fails;
 * - a manifest source glob or spec path missing from `paths:` fails;
 * - a workflow env flag missing, disabled, unused or contradicting the flag the
 *   spec reads fails;
 * - an explicit Playwright invocation omitting a manifest spec fails (the
 *   workflow instead passes `--specs` so the manifest is the list).
 *
 * `--specs` prints the wired spec paths for `npx playwright test`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = join(ROOT, 'e2e', 'offline-suite.json');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'e2e-offline.yml');

/** Turn a workflow path glob (`*`, `**`, `?`) into an anchored RegExp. */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else if ('\\^$+.()|{}[]'.includes(char)) {
      out += `\\${char}`;
    } else {
      out += char;
    }
  }
  return new RegExp(`^${out}$`);
}

/** Whether a repo-relative path matches a workflow path glob. */
export function matchesGlob(file, glob) {
  return globToRegExp(glob).test(file);
}

/** The `paths:` entries under `on.pull_request` in a workflow file. */
export function parseWorkflowPaths(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*paths:\s*$/.test(line));
  if (start === -1) return [];
  const paths = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const match = /^\s*-\s+['"]?([^'"\s]+)['"]?\s*$/.exec(line);
    if (!match) break;
    paths.push(match[1]);
  }
  return paths;
}

/** The `run` command and `env` map of the workflow's `Offline suite` step. */
export function parseOfflineStep(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*-\s+name:\s*Offline suite\s*$/.test(line));
  if (start === -1) return { run: '', env: {} };

  const stepIndent = /^(\s*)/.exec(lines[start])[1].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const indent = /^(\s*)/.exec(lines[i])[1].length;
    if (lines[i].trim() && indent <= stepIndent && /^\s*-\s+name:/.test(lines[i])) {
      end = i;
      break;
    }
    if (lines[i].trim() && indent < stepIndent) {
      end = i;
      break;
    }
  }

  let run = '';
  const env = {};
  for (let i = start + 1; i < end; i += 1) {
    const runMatch = /^(\s*)run:\s*(.*)$/.exec(lines[i]);
    if (runMatch) {
      const indent = runMatch[1].length;
      const value = runMatch[2].trim();
      if (/^[|>][-+]?$/.test(value)) {
        const body = [];
        let j = i + 1;
        for (; j < end; j += 1) {
          if (lines[j].trim() && /^(\s*)/.exec(lines[j])[1].length <= indent) break;
          body.push(lines[j]);
        }
        run = body.join('\n');
        i = j - 1;
      } else {
        run = value;
      }
      continue;
    }
    const envMatch = /^(\s*)env:\s*$/.exec(lines[i]);
    if (envMatch) {
      const indent = envMatch[1].length;
      for (let j = i + 1; j < end; j += 1) {
        if (!lines[j].trim()) continue;
        const lineIndent = /^(\s*)/.exec(lines[j])[1].length;
        if (lineIndent <= indent) break;
        const entry = /^\s+([A-Z][A-Z0-9_]*):\s*(.*?)\s*$/.exec(lines[j]);
        if (entry) env[entry[1]] = entry[2];
      }
    }
  }
  return { run, env };
}

/** The `*_E2E` flags a spec reads through `process.env.<FLAG> === '1'`. */
export function parseSpecFlags(source) {
  const flags = new Set();
  const pattern = /process\.env\.([A-Z0-9_]+_E2E)\s*===\s*['"]1['"]/g;
  let match;
  while ((match = pattern.exec(source)) !== null) flags.add(match[1]);
  return [...flags];
}

/** Every problem with the offline suite manifest and its workflow wiring. */
export function validate({ manifest, workflow, specFiles, readSpec, trackedFiles }) {
  const errors = [];
  if (!manifest || manifest.schemaVersion !== 1) {
    errors.push('e2e/offline-suite.json: schemaVersion must be 1');
  }

  const specs = Array.isArray(manifest?.specs) ? manifest.specs : [];
  const excluded = Array.isArray(manifest?.excluded) ? manifest.excluded : [];
  const specSet = new Set(specFiles);
  const wired = new Set();
  const excludedSet = new Set();

  for (const row of specs) {
    if (!row?.spec) {
      errors.push('e2e/offline-suite.json: a specs row has no "spec"');
      continue;
    }
    if (wired.has(row.spec))
      errors.push(`e2e/offline-suite.json: "${row.spec}" appears twice in specs`);
    wired.add(row.spec);
    if (!specSet.has(row.spec)) {
      errors.push(`e2e/offline-suite.json: "${row.spec}" names a spec file that does not exist`);
    }
    if (!Array.isArray(row.sources) || row.sources.length === 0) {
      errors.push(`e2e/offline-suite.json: "${row.spec}" lists no source globs`);
    }
  }

  for (const row of excluded) {
    if (!row?.spec) {
      errors.push('e2e/offline-suite.json: an excluded row has no "spec"');
      continue;
    }
    if (excludedSet.has(row.spec)) {
      errors.push(`e2e/offline-suite.json: "${row.spec}" appears twice in excluded`);
    }
    excludedSet.add(row.spec);
    if (!specSet.has(row.spec)) {
      errors.push(
        `e2e/offline-suite.json: excluded "${row.spec}" names a spec file that does not exist`
      );
    }
    if (typeof row.reason !== 'string' || row.reason.trim() === '') {
      errors.push(`e2e/offline-suite.json: excluded "${row.spec}" gives no reason`);
    }
    if (wired.has(row.spec)) {
      errors.push(`e2e/offline-suite.json: "${row.spec}" is both wired and excluded`);
    }
  }

  for (const file of specFiles) {
    if (!wired.has(file) && !excludedSet.has(file)) {
      errors.push(
        `e2e/offline-suite.json: "${file}" is neither in the offline manifest nor excluded with a reason`
      );
    }
  }

  const paths = parseWorkflowPaths(workflow);
  const pathSet = new Set(paths);
  const { run, env } = parseOfflineStep(workflow);
  if (!run)
    errors.push('.github/workflows/e2e-offline.yml: no "Offline suite" step with a run command');

  for (const path of paths) {
    if (!trackedFiles.some((file) => matchesGlob(file, path))) {
      errors.push(
        `.github/workflows/e2e-offline.yml: paths entry "${path}" matches no tracked file`
      );
    }
  }

  const usedFlags = new Set();
  for (const row of specs) {
    if (!row?.spec) continue;
    if (!pathSet.has(row.spec)) {
      errors.push(`.github/workflows/e2e-offline.yml: paths filter does not list "${row.spec}"`);
    }
    for (const glob of row.sources ?? []) {
      if (!pathSet.has(glob)) {
        errors.push(
          `.github/workflows/e2e-offline.yml: paths filter does not list "${glob}" (source of "${row.spec}")`
        );
      }
    }

    const specSource = specSet.has(row.spec) ? readSpec(row.spec) : '';
    const flags = parseSpecFlags(specSource);
    if (row.env === null || row.env === undefined || row.env === '') {
      if (flags.length > 0) {
        errors.push(
          `e2e/offline-suite.json: "${row.spec}" declares no env flag but reads ${flags.join(', ')}`
        );
      }
    } else {
      if (flags.length === 0) {
        errors.push(
          `e2e/offline-suite.json: "${row.spec}" declares env flag "${row.env}" but reads no *_E2E flag`
        );
      } else if (flags.length !== 1 || flags[0] !== row.env) {
        errors.push(
          `e2e/offline-suite.json: "${row.spec}" declares env flag "${row.env}" but reads ${flags.join(', ')}`
        );
      }
      usedFlags.add(row.env);
      if (!Object.hasOwn(env, row.env)) {
        errors.push(
          `.github/workflows/e2e-offline.yml: env block lacks "${row.env}", required by "${row.spec}"`
        );
      } else if (/^(?:'0'|"0"|0|false)$/i.test(env[row.env].trim())) {
        errors.push(
          `.github/workflows/e2e-offline.yml: env "${row.env}" is set to ${env[row.env]}, which never enables "${row.spec}"`
        );
      }
    }
  }

  for (const name of Object.keys(env)) {
    if (name.endsWith('_E2E') && !usedFlags.has(name)) {
      errors.push(
        `.github/workflows/e2e-offline.yml: env sets "${name}" but no wired spec reads it`
      );
    }
  }

  if (run) {
    if (!/playwright\s+test/.test(run)) {
      errors.push(
        '.github/workflows/e2e-offline.yml: the Offline suite step does not run Playwright'
      );
    }
    const generated = /scripts\/check-e2e-wiring\.mjs\s+--specs/.test(run);
    if (generated) {
      // The invocation takes every manifest spec from this script; the gate
      // still checks the manifest itself above.
    } else {
      const invoked = new Set(run.match(/e2e\/[A-Za-z0-9._/-]+\.spec\.ts/g) ?? []);
      for (const row of specs) {
        if (row?.spec && !invoked.has(row.spec)) {
          errors.push(
            `.github/workflows/e2e-offline.yml: Playwright invocation omits manifest spec "${row.spec}"`
          );
        }
      }
      for (const spec of invoked) {
        if (!wired.has(spec)) {
          errors.push(
            `.github/workflows/e2e-offline.yml: Playwright invocation runs "${spec}", which is not in the offline manifest`
          );
        }
      }
    }
  }

  return errors;
}

export function main(argv = process.argv.slice(2), log = console.log, error = console.error) {
  if (argv.includes('--help')) {
    log('check-e2e-wiring: keeps the offline E2E manifest and workflow wiring in sync.');
    log('  --specs  print the wired spec paths for npx playwright test');
    return 0;
  }

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (argv.includes('--specs')) {
    log((manifest.specs ?? []).map((row) => row.spec).join('\n'));
    return 0;
  }

  const workflow = readFileSync(WORKFLOW, 'utf8');
  const specFiles = readdirSync(join(ROOT, 'e2e'))
    .filter((file) => file.endsWith('.spec.ts'))
    .sort()
    .map((file) => `e2e/${file}`);
  const trackedFiles = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  const readSpec = (spec) => readFileSync(join(ROOT, spec), 'utf8');

  const errors = validate({ manifest, workflow, specFiles, readSpec, trackedFiles });
  if (errors.length > 0) {
    error(`check-e2e-wiring: ${errors.length} problem(s):`);
    for (const message of errors) error(`  ✗ ${message}`);
    return 1;
  }

  log(
    `check-e2e-wiring: ${manifest.specs.length} offline specs wired, ` +
      `${manifest.excluded.length} excluded with reasons, workflow paths cover them.`
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
