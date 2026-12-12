#!/usr/bin/env node
/**
 * Fails when this pull request and another open one add different migration
 * files under the same version.
 *
 * `check-migration-drift.mjs` already refuses two files claiming one version,
 * but it can only see one tree: on #2432 and #2424 every check was green on the
 * branch that added `20270310000000_perf_samples_launch_phases.sql` and on the
 * branch that added `20270310000000_chat_draft_hidden_thread.sql`, and the
 * collision appeared only once both were merged. The integration then recorded
 * the version once and skipped the other file, whose columns the merged deploy
 * wrote on every beacon (#2435).
 *
 * So the missing half is the comparison across *open* pull requests: the two
 * branches are visible together before either merges, which is the only moment
 * the second file can still be renumbered cheaply.
 *
 * A shared version is a collision only when the file names differ: a branch
 * stacked on another carries the same file, and the same file is not two
 * migrations.
 *
 * Needs `GITHUB_TOKEN` and `GITHUB_REPOSITORY`; the workflow's token is enough
 * (`pull-requests: read`). Runs on a pull request only.
 *
 * Runs as `npm run check:migrations:collisions` on a pull request, where the
 * workflow supplies the token and the repository.
 */

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations');
export const MIGRATIONS_PATH = 'supabase/migrations';

/** A file under `supabase/migrations/`. */
const MIGRATION_FILE = /^(\d{14})_[a-z0-9_]+\.sql$/;

/** `20270310000000_perf_samples_launch_phases.sql` -> `{ version, file }`. */
export function versionOf(file) {
  const name = String(file).split('/').pop();
  const match = MIGRATION_FILE.exec(name);
  return match ? { version: match[1], file: name } : null;
}

/** The migrations in a list of file names, ignoring anything the pattern does not name. */
export function migrationsOf(files) {
  return [...files].map(versionOf).filter((migration) => migration !== null);
}

/** Names in `files` that `base` does not hold: what this branch adds. */
export function addedFiles(files, base) {
  const known = new Set(base);
  return [...files].filter((file) => !known.has(file));
}

/**
 * Versions this pull request and another one both add, with different file
 * names. The same name on both sides is a stacked branch, not a collision.
 */
export function collisions(ours, theirs) {
  const byVersion = new Map(ours.map((migration) => [migration.version, migration.file]));
  return theirs
    .filter((migration) => {
      const mine = byVersion.get(migration.version);
      return mine !== undefined && mine !== migration.file;
    })
    .map((migration) => ({
      version: migration.version,
      ours: byVersion.get(migration.version),
      theirs: migration.file,
    }))
    .sort((a, b) => a.version.localeCompare(b.version));
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

/** The files under the migrations directory at `ref`, as `supabase/migrations/…` paths. */
export function filesAt(ref) {
  const out = git(['ls-tree', '--name-only', ref, `${MIGRATIONS_PATH}/`]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((path) => path.split('/').pop());
}

/** The migration files this branch adds, relative to the merge base with `main`. */
export function filesThisBranchAdds(baseRef) {
  const out = git(['diff', '--name-only', `${baseRef}...HEAD`, '--', MIGRATIONS_PATH]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((path) => path.split('/').pop());
}

async function api(fetchImpl, token, path) {
  const response = await fetchImpl(`https://api.github.com${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return response.json();
}

/**
 * Compares this branch's added versions with every other open pull request's,
 * and returns the collisions. `ours` and `theirs` are computed from the same
 * base (`origin/main`), so only what each branch adds can collide.
 */
export async function findCollisions({
  token,
  repo,
  prNumber,
  baseRef = 'origin/main',
  fetchImpl = fetch,
  log = console.log,
  /** Injection seams for the tests: the git side of the read. */
  oursAdded,
  mainFiles: baseFiles,
} = {}) {
  const ours = migrationsOf(oursAdded ?? filesThisBranchAdds(baseRef));
  if (ours.length === 0) {
    log('No migration in this change; nothing to collide.');
    return [];
  }

  const mainFiles = baseFiles ?? filesAt(baseRef);
  const open = await api(fetchImpl, token, `/repos/${repo}/pulls?state=open&per_page=100`);
  const others = open.filter((pull) => pull.number !== prNumber && !pull.draft);

  const found = [];
  for (const pull of others) {
    const listing = await api(
      fetchImpl,
      token,
      `/repos/${repo}/contents/${MIGRATIONS_PATH}?ref=${pull.head.sha}`
    );
    const names = Array.isArray(listing) ? listing.map((entry) => entry.name) : [];
    const theirs = migrationsOf(addedFiles(names, mainFiles));
    for (const collision of collisions(ours, theirs)) {
      found.push({ ...collision, pull: pull.number, title: pull.title });
    }
  }

  return found;
}

function readDirFiles(dir) {
  try {
    return readdirSync(dir).filter((file) => file.endsWith('.sql'));
  } catch {
    return [];
  }
}

export async function main(env = process.env) {
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  const prNumber = Number(env.PR_NUMBER ?? env.GITHUB_REF?.match(/\/pull\/(\d+)\//)?.[1] ?? NaN);

  if (!token || !repo) {
    console.log(
      'No GITHUB_TOKEN / GITHUB_REPOSITORY, so there are no open pull requests to compare with. ' +
        'The single-tree duplicate check in `npm run check:migrations` still runs.'
    );
    return 0;
  }
  if (!Number.isInteger(prNumber)) {
    console.log('Not a pull request run; nothing to compare across branches.');
    return 0;
  }

  const local = migrationsOf(readDirFiles(MIGRATIONS_DIR));
  if (local.length === 0) {
    console.log('No migration files in the repository; nothing to compare.');
    return 0;
  }

  const found = await findCollisions({ token, repo, prNumber });
  if (found.length === 0) {
    console.log('No open pull request adds a different migration under this version.');
    return 0;
  }

  console.log(
    'ERROR: another open pull request adds a different migration under the same version. ' +
      'Whichever merges second records the version once, skips its own file, and ships code ' +
      'against schema production never received (#2435):'
  );
  for (const { version, ours, theirs, pull, title } of found) {
    console.log(`  - ${version}: ${ours} (this pull request) and ${theirs} (#${pull} — ${title})`);
  }
  console.log('  Fix: renumber the later file to a version after every other one.');
  return 1;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.log(`check-migration-collisions: ${error.message}`);
      process.exitCode = 1;
    });
}
