#!/usr/bin/env node
/**
 * Holds every sentence a copy source owns against the backend, repo-wide, with a
 * debt list that may only shrink.
 *
 * `shared/copy/<surface>.json` is the repository's one source for member-facing
 * words (ADR-0098), and the server is its third client. #2459 gave ten sources a
 * `server` block and a gate that refused a backend literal restating one of
 * *their* sentences — and that gate cannot see the next drift, because a
 * declaration is written after somebody notices one. It missed the six-site
 * duplicate of `verify.json .unexpected`, spelled without its marks and so
 * invisible to an exact-text search (#2467).
 *
 * So the gate reads every value in `shared/copy/*.json` that reads as a
 * sentence, compares it with every whole string literal in `backend/**` on a
 * normalized key, and passes a pair only when
 * `scripts/copy-literals-baseline.json` lists it. The list may only shrink: a
 * pair that is not listed fails (new drift), and a row that no longer matches
 * fails too (stale — it was converted, so delete the row). A row marked
 * `coincidence` is the exception that stays: the words are the same, the owner
 * is not, and the reason is written beside it.
 *
 * This is the end of what a text comparison can do. A *reworded* retype — the
 * plan card's «بيانات اشتراكك» answered as «بيانات الاشتراك» — matches no
 * value and cannot be caught here; the copy review and `check:parity` are what
 * find those, and #2459's grep is what found the two that had already drifted.
 *
 * Usage:
 *
 *   npm run check:copy-literals              # the gate
 *   npm run check:copy-literals -- --report  # the rows, as JSON, grouped by file
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sources } from './generate-copy.mjs';

/**
 * A sentence, not a single word: at least ten characters and more than one
 * word. Every row is a whole phrase a member reads; a one-word value
 * (`mcp-store.json .more`) is a vocabulary choice that unrelated screens and
 * backend code legitimately share, and refusing it would refuse a coincidence.
 */
export const MIN_SENTENCE = 10;

/** The debt list, keyed by file and normalized sentence. */
export const BASELINE = 'scripts/copy-literals-baseline.json';

/**
 * The key two spellings of one sentence share: NFKC, no combining marks
 * (`U+064B`–`U+0652` and `U+0670`), `أإآٱ` read as `ا`, and `ى` as `ي`. Used for
 * matching only — the wire's bytes are never rewritten by this gate.
 */
export function sentenceKey(value) {
  return value
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
}

/** True for a value the gate treats as a sentence rather than a word. */
export function readsAsSentence(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= MIN_SENTENCE && /\s/.test(trimmed);
}

/**
 * `key -> { value, owners }` for every sentence any source owns, including the
 * sources that have not declared a `server` block: the gate's question is
 * whether the backend restates a source, not whether the source promised it.
 */
export function copySentences(rows) {
  const sentences = new Map();
  for (const { file, source } of rows) {
    for (const [key, value] of Object.entries(source.strings ?? {})) {
      if (!readsAsSentence(value)) continue;
      const at = sentenceKey(value);
      const entry = sentences.get(at) ?? { value, owners: [] };
      entry.owners.push(`${file} .${key}`);
      sentences.set(at, entry);
    }
  }
  for (const entry of sentences.values()) entry.owners.sort();
  return sentences;
}

/** The generated modules: the owner's own words, never a second copy. */
export function generatedFiles(rows) {
  return rows
    .map(({ source }) => source.server?.file)
    .filter((file) => typeof file === 'string' && file.length > 0);
}

/** Whole string literals in a source file, with the line each sits on. */
export function literals(text) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const trimmed = line.trimStart();
    // A comment quoting a sentence is prose about the copy, not a second copy.
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    for (const match of line.matchAll(/'([^'\\]*)'|"([^"\\]*)"|`([^`\\]*)`/g)) {
      const value = match[1] ?? match[2] ?? match[3];
      if (value === undefined || value.includes('${')) continue;
      found.push({ line: index + 1, value });
    }
  });
  return found;
}

/**
 * `{ file, line, value, owner }` for every sentence a file types out. The owner
 * is the first source that carries the sentence, in source order, so the report
 * names one file and key rather than a shuffle of the same words.
 */
export function violations(text, sentences, file) {
  const found = [];
  for (const { line, value } of literals(text)) {
    const entry = sentences.get(sentenceKey(value));
    if (!entry) continue;
    found.push({ file, line, value, owner: entry.owners[0] });
  }
  return found;
}

/** `file -> normalized sentence` is the identity a baseline row stands for. */
export function rowKey(file, value) {
  return `${file}\u0000${sentenceKey(value)}`;
}

/**
 * Reads the debt list and checks it against the sentences the sources own:
 * `{ rows, duplicates, staleOwners }`. Duplicate keys and an owner no source
 * claims are mistakes in the file, not debt.
 */
export function baselineRows(baseline, sentences) {
  const rows = baseline.rows ?? [];
  const keys = new Set();
  const duplicates = [];
  const staleOwners = [];
  for (const row of rows) {
    const key = rowKey(row.file, row.value);
    if (keys.has(key)) duplicates.push(row);
    keys.add(key);
    const entry = sentences.get(sentenceKey(row.value));
    if (!entry || !entry.owners.includes(row.owner)) staleOwners.push(row);
  }
  return { rows, duplicates, staleOwners };
}

/** `{ new, stale, baseline }` for every pair the tree carries. */
export function audit(offenders, baseline, sentences) {
  const { rows, duplicates, staleOwners } = baselineRows(baseline, sentences);
  const listed = new Map(rows.map((row) => [rowKey(row.file, row.value), row]));
  const fresh = offenders.filter((offender) => !listed.has(rowKey(offender.file, offender.value)));
  const present = new Set(offenders.map((offender) => rowKey(offender.file, offender.value)));
  const stale = rows.filter((row) => !present.has(rowKey(row.file, row.value)));
  return { new: fresh, stale, duplicates, staleOwners, rows };
}

/** Tracked and untracked-not-ignored TypeScript under the backend root. */
export function listedFiles(cwd = process.cwd(), exempt = []) {
  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  return listed
    .split('\0')
    .filter((file) => file.startsWith('backend/'))
    .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
    .filter((file) => !file.includes('/__tests__/'))
    .filter((file) => !file.endsWith('.test.ts'))
    .filter((file) => !exempt.includes(file));
}

/** Every pair the tree carries, in source order. */
export function scan(files, sentences, cwd = process.cwd()) {
  const offenders = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(resolve(cwd, file), 'utf8');
    } catch {
      continue;
    }
    offenders.push(...violations(text, sentences, file));
  }
  return offenders;
}

/** The report: one row per pair, in the shape the baseline file holds. */
export function report(offenders, existing, log = console.log) {
  const notes = new Map((existing.rows ?? []).map((row) => [rowKey(row.file, row.value), row]));
  const byFile = new Map();
  for (const offender of offenders) {
    const key = rowKey(offender.file, offender.value);
    const rows = byFile.get(offender.file) ?? new Map();
    const seen = rows.get(key) ?? { ...offender, occurrences: 0 };
    seen.occurrences += 1;
    rows.set(key, seen);
    byFile.set(offender.file, rows);
  }
  let listed = 0;
  let fresh = 0;
  for (const [file, rows] of [...byFile].sort(([left], [right]) => left.localeCompare(right))) {
    log(`${file} (${rows.size})`);
    for (const { value, owner, line, occurrences } of rows.values()) {
      const note = notes.get(rowKey(file, value));
      if (note) listed += 1;
      else fresh += 1;
      const count = occurrences > 1 ? `  ×${occurrences}` : '';
      log(`  ${line}: ${value}${count}`);
      log(`    ${owner}${note?.coincidence ? ' — coincidence' : ''}`);
    }
  }
  const stale = (existing.rows ?? []).filter(
    (row) => !offenders.some((o) => rowKey(o.file, o.value) === rowKey(row.file, row.value))
  ).length;
  log('');
  log(`${listed + fresh} pairs: ${listed} listed, ${fresh} new, ${stale} stale.`);
}

/** The debt list, or an empty one when the file has not been committed yet. */
export function readBaseline(cwd) {
  let text;
  try {
    text = readFileSync(resolve(cwd, BASELINE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { rows: [] };
    throw error;
  }
  const baseline = JSON.parse(text);
  if (!Array.isArray(baseline.rows)) {
    throw new Error(`${BASELINE}: "rows" must be an array`);
  }
  return baseline;
}

export async function main({ cwd = process.cwd(), log = console.log, args = [] } = {}) {
  const rows = await sources();
  const sentences = copySentences(rows);
  const baseline = readBaseline(cwd);
  const offenders = scan(listedFiles(cwd, generatedFiles(rows)), sentences, cwd);

  if (args.includes('--report')) {
    report(offenders, baseline, log);
    return 0;
  }

  const { new: fresh, stale, duplicates, staleOwners } = audit(offenders, baseline, sentences);
  if (
    fresh.length === 0 &&
    stale.length === 0 &&
    duplicates.length === 0 &&
    staleOwners.length === 0
  ) {
    log(
      `Every copy sentence the server restates is on the debt list; ` +
        `${baseline.rows.length} rows, none new.`
    );
    return 0;
  }

  for (const { file, line, value, owner } of fresh) {
    log(`${file}:${line}: ${value}`);
    log(`  owned by ${owner}`);
    log(
      `  add {"file":"${file}","value":"…","owner":"${owner}"} to ${BASELINE}, ` +
        'or convert it now'
    );
  }
  for (const row of stale) {
    log(`${BASELINE}: ${row.file} '${row.value}' is stale — no literal matches it.`);
    log('  It was converted (or reworded): delete the row.');
  }
  for (const row of duplicates) {
    log(`${BASELINE}: ${row.file} '${row.value}' is listed twice.`);
  }
  for (const row of staleOwners) {
    log(`${BASELINE}: ${row.file} '${row.value}' names ${row.owner}, which no source owns now.`);
    log('  Fix the row: the owner moved, or the sentence changed.');
  }
  log('');
  log('A sentence the server delivers lives in its `shared/copy/<surface>.json`');
  log('source; the route imports the generated module, and the source declares a');
  log('`server` block so `check:copy` holds the module. The debt list exists so');
  log(`the backlog can be converted one area at a time, never grown: ${BASELINE}.`);
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = await main({ args: process.argv.slice(2) });
}
