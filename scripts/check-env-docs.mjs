#!/usr/bin/env node
/**
 * Requires the environment a deployment reads to be the environment it is told
 * about: every key the app reads with `process.env.<KEY>` needs a row in
 * `example.env` and a row in the README environment table.
 *
 * Comparing the two documentation files alone is green by construction — a key
 * read by the code and set by no deployment (the old `NEXT_PUBLIC_APP_URL`) is
 * invisible to both. So the code is the third list, and the gate measures the
 * pair a deploy actually needs: what the app reads, and what it is told to set.
 *
 * Platform-injected keys are the exception (`PLATFORM_KEYS`): the runtime or the
 * build tool supplies them, so documenting one would promise a settable knob a
 * deployment does not have.
 *
 * Usage: `npm run check:env-docs`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENV_TEMPLATE = 'example.env';
export const README = 'README.md';

/** Where a deployment's own configuration is read. */
export const SCANNED_ROOTS = [
  'app/',
  'backend/',
  'frontend/',
  'shared/',
  'proxy.ts',
  'next.config.js',
];

const SCANNED_EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js'];

/** Test files set throwaway keys on purpose; generated files are not sources. */
export const EXCLUDED = ['__tests__/', '.test.', '.spec.', 'backend/config/generated/'];

/**
 * Injected by the runtime or the build tool, never by a deployment's env file:
 * `NODE_ENV` and `ANALYZE` come from Node and the analyzer invocation, `RENDER*`
 * and `VERCEL_ENV` from the host, `SENTRY_RELEASE` from the release build.
 */
export const PLATFORM_KEYS = new Set([
  'ANALYZE',
  'NODE_ENV',
  'RENDER',
  'RENDER_INSTANCE_ID',
  'SENTRY_RELEASE',
  'VERCEL_ENV',
]);

export const isScanned = (file) =>
  SCANNED_ROOTS.some((root) => file === root || file.startsWith(root)) &&
  SCANNED_EXTENSIONS.some((extension) => file.endsWith(extension)) &&
  !EXCLUDED.some((excluded) => file.includes(excluded));

/** Every file the repo would ship: tracked, plus untracked that git does not ignore. */
export function listedFiles(cwd = process.cwd()) {
  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  );
  return listed.split('\0').filter(Boolean);
}

function readText(file, cwd) {
  try {
    return readFileSync(resolve(cwd, file), 'utf8');
  } catch {
    return null;
  }
}

/** A comment may name a key it talks about; it does not read it. */
function isComment(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
}

const READ = /process\.env\.([A-Z][A-Z0-9_]*)/g;

/** `{ key, line }` for every `process.env.KEY` read in `text`. */
export function envReads(text) {
  const reads = [];
  text.split('\n').forEach((line, index) => {
    if (isComment(line)) return;
    for (const match of line.matchAll(READ)) reads.push({ key: match[1], line: index + 1 });
  });
  return reads;
}

/** `key -> [{ file, line }]` for every read in the scanned files. */
export function scan(files, cwd = process.cwd()) {
  const reads = new Map();
  for (const file of files) {
    if (!isScanned(file)) continue;
    const text = readText(file, cwd);
    if (text === null) continue;
    for (const { key, line } of envReads(text)) {
      const found = reads.get(key) ?? [];
      found.push({ file, line });
      reads.set(key, found);
    }
  }
  return reads;
}

/** Keys declared in `example.env`. */
export function exampleKeys(text) {
  return new Set([...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]));
}

/** Keys in the README environment table. */
export function readmeKeys(text) {
  return new Set([...text.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`/gm)].map((match) => match[1]));
}

/** The lines that mention `key`, for an error the reader can act on. */
const where = (reads, key) =>
  reads
    .get(key)
    .map(({ file, line }) => `    ${file}:${line}`)
    .join('\n');

export function main({
  cwd = process.cwd(),
  files = listedFiles(cwd),
  log = console.log,
  error = console.error,
} = {}) {
  const envTemplate = readFileSync(resolve(cwd, ENV_TEMPLATE), 'utf8');
  const readme = readFileSync(resolve(cwd, README), 'utf8');

  const templateKeys = exampleKeys(envTemplate);
  const documentedKeys = readmeKeys(readme);
  const reads = scan(files, cwd);
  const codeKeys = new Set(reads.keys());

  const undocumentedInReadme = [...templateKeys].filter((key) => !documentedKeys.has(key)).sort();
  const undocumentedInTemplate = [...documentedKeys].filter((key) => !templateKeys.has(key)).sort();
  const readButUndocumented = [...codeKeys].filter((key) => !PLATFORM_KEYS.has(key)).sort();

  const missingFromTemplate = readButUndocumented.filter((key) => !templateKeys.has(key));
  const missingFromReadme = readButUndocumented.filter((key) => !documentedKeys.has(key));

  let failed = false;

  if (missingFromTemplate.length > 0) {
    failed = true;
    error('ERROR: Keys read by app code but missing from example.env:');
    for (const key of missingFromTemplate) error(`  - ${key}\n${where(reads, key)}`);
  }

  if (missingFromReadme.length > 0) {
    failed = true;
    error('ERROR: Keys read by app code but missing from the README environment table:');
    for (const key of missingFromReadme) error(`  - ${key}\n${where(reads, key)}`);
  }

  if (undocumentedInReadme.length > 0) {
    failed = true;
    error('ERROR: Keys present in example.env but missing from the README environment table:');
    for (const key of undocumentedInReadme) error(`  - ${key}`);
  }

  if (undocumentedInTemplate.length > 0) {
    failed = true;
    error('ERROR: Keys documented in the README environment table but missing from example.env:');
    for (const key of undocumentedInTemplate) error(`  - ${key}`);
  }

  if (failed) {
    error(
      `\nDocument every key the app reads in example.env and the README "Environment Variables" ` +
        `table (or list a platform-injected one in PLATFORM_KEYS), then re-run.`
    );
    return 1;
  }

  log(
    `OK: all ${templateKeys.size} example.env keys are documented in README.md ` +
      `(${documentedKeys.size} documented keys), and all ${readButUndocumented.length} keys ` +
      `read by app code are in both.`
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main();
}
