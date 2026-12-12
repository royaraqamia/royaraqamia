#!/usr/bin/env node
/**
 * The pull-request half of the migration safety vet.
 *
 * `check-migration-safety.mjs` can only see the migrations the linked project
 * has not recorded, so its verdict arrives after the merge — the failure that
 * opened #2055. This script applies the same rules to the migrations a pull
 * request adds or edits. It needs no credentials and no project history: the
 * only input is the diff against the base branch.
 *
 * Usage:
 *   node scripts/check-migration-safety-pr.mjs             # changed vs origin/main
 *   node scripts/check-migration-safety-pr.mjs --base <rev>
 *   node scripts/check-migration-safety-pr.mjs <file.sql>...
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

import { changedMigrations } from './check-migration-grants.mjs';
import { findUnsafeStatements } from './check-migration-safety.mjs';

/**
 * A migration whose body is only comments records a version and applies
 * nothing. `20260718105449` was exactly that — four comment lines standing in
 * for the base schema (#2443) — and the version list was the only thing checked
 * at the time, so the file landed. A version is a promise that the file carries
 * the change it is named for; the one deliberate exception was the stub this
 * repository has now replaced with the schema itself.
 */
export function findEmptyMigration(sql) {
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  if (/^[\s;]*$/.test(body)) {
    return {
      reason: 'the file is comments only: it records a version and applies no SQL',
      statement: 'create the schema the version claims, or drop the empty file',
    };
  }
  return null;
}

/** The same findings the pending vet would report, over the changed files. */
export function vetChanged(files, readFile = readFileSync, log = console.log) {
  const findings = [];

  if (files.length === 0) {
    log('No migrations to vet.');
    return 0;
  }

  for (const file of files) {
    let sql;
    try {
      sql = readFile(file, 'utf8');
    } catch {
      continue; // Deleted or renamed out of the diff.
    }
    const empty = findEmptyMigration(sql);
    if (empty) {
      findings.push({ file, ...empty });
      continue;
    }
    for (const finding of findUnsafeStatements(sql)) findings.push({ file, ...finding });
  }

  if (findings.length === 0) {
    log('Every drop in this change is recreated or declares a replacement.');
    return 0;
  }

  log(`${findings.length} finding(s) need a human before they can be applied:`);
  for (const finding of findings) {
    log(`  - ${finding.file}: ${finding.reason}`);
    log(`      ${finding.statement.slice(0, 160)}`);
  }
  log('');
  log('A drop of a different kind of object can be declared directly above it as');
  log('  -- @safety-replace: <dropped object> -> <replacement object> (ADR-####)');
  log('The replacement must be created in the same file; anything else still refuses.');
  log('See docs/supabase.md ("Forbidden without explicit human approval") and ADR-0041.');
  return 1;
}

export function main(argv = process.argv.slice(2), log = console.log) {
  let base = 'origin/main';
  const files = [];

  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') {
      base = argv[index + 1] ?? base;
      index += 1;
    } else {
      files.push(argv[index]);
    }
  }

  let targets = files;
  if (targets.length === 0) {
    try {
      targets = changedMigrations(base);
    } catch (error) {
      log(`ERROR: could not diff against ${base}, so there is nothing to vet: ${error.message}`);
      log('Fetch the base branch, or pass --base <rev> / explicit migration files.');
      return 1;
    }
  }

  if (targets.length === 0) {
    log(`No migrations changed against ${base}. Nothing to vet.`);
    return 0;
  }

  return vetChanged(
    targets.map((file) => resolve(file)),
    readFileSync,
    log
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main();
}
