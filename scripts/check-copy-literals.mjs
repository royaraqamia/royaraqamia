#!/usr/bin/env node
/**
 * Requires the sentences a copy source declares for the server to be read from
 * that source's generated module, never typed into a backend file.
 *
 * `shared/copy/<surface>.json` is the repository's one source for member-facing
 * words (ADR-0098). It renders the site's module, the app's object and — when a
 * source declares `server` — the server's module, because the sentence a route
 * answers with is the same sentence the screen would draw. The declaration is
 * what makes the third client real: before it, a controller retyped the words
 * and nothing compared them (#2459). The MCP store proved the cost — the plan
 * cap was «تطبيقًا» in the source and «تطبيقاً» on the wire, two bytes apart and
 * identical on screen, on one page, from one refusal, in one session.
 *
 * So this gate refuses a whole string literal in `backend/**` that is one of a
 * declared source's sentences, and names the file and key that own it. Three
 * things are out of scope by construction:
 *
 *   - a source with no `server` block has not promised its words reach the
 *     wire; refusing `'رابط'` or `'أخرى'` because some screen also labels a
 *     button with it would refuse a coincidence, not a second source;
 *   - a value shorter than `MIN_SENTENCE` characters or made of one word is a
 *     word two vocabularies may legitimately share (`mcp-store.json .more`),
 *     not a phrase the server delivers — the `EXEMPT` rows below hold the
 *     multi-word coincidences that do reach the wire;
 *   - a template with an interpolation composes a sentence rather than
 *     restating one, so it is left to review.
 *
 * The generated modules themselves are exempt, and so are tests: a test may
 * compare the wire's exact bytes, which is the opposite of retyping them.
 *
 * Usage: `npm run check:copy-literals`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sources } from './generate-copy.mjs';

/**
 * A sentence, not a single word: at least ten characters and more than one
 * word. Every refused value is a whole phrase a member reads; a one-word value
 * (`mcp-store.json .more`) is a vocabulary choice that unrelated screens and
 * backend code legitimately share, and refusing it would refuse a coincidence.
 */
export const MIN_SENTENCE = 10;

/**
 * A literal that equals a declared sentence and still is not a second copy:
 * the words coincide while the owner does not. Each row names one value in one
 * file and says why, so the exemption cannot widen into a silent hole.
 */
export const EXEMPT = [
  {
    file: 'backend/services/chat/chat-agent-tools.ts',
    value: 'الاسم مطلوب',
    reason:
      'a Zod message on the assistant’s tool arguments (a booking, a training ' +
      'application, a project request), not the profile card’s sentence: the ' +
      'words are the same, the field is not.',
  },
];

export const isExempt = (file, value) =>
  EXEMPT.some((row) => row.file === file && row.value === value);

/** `{ file, key, value }` for every sentence a source declares to the server. */
export function declaredSources(rows) {
  const declared = [];
  for (const { file, source } of rows) {
    if (!source.server) continue;
    for (const [key, value] of Object.entries(source.strings ?? {})) {
      if (typeof value !== 'string') continue;
      if (value.trim().length < MIN_SENTENCE) continue;
      if (!/\s/.test(value.trim())) continue;
      declared.push({ file, key, value });
    }
  }
  return declared;
}

/** The generated modules: the owner's own words, never a second copy. */
export function generatedFiles(rows) {
  return rows
    .map(({ source }) => source.server?.file)
    .filter((file) => typeof file === 'string' && file.length > 0);
}

/**
 * `value -> the sources that own it`. A value can belong to two sources by
 * accident (`planPro` is a plan's name in the card and in the usage report), so
 * the message names every owner rather than picking one.
 */
export function sentenceIndex(declared) {
  const index = new Map();
  for (const { file, key, value } of declared) {
    const owners = index.get(value) ?? [];
    owners.push(`${file} .${key}`);
    index.set(value, owners);
  }
  return index;
}

/** `{ line, owner, text }` for every declared sentence the file types out. */
export function violations(text, index, file = '') {
  const found = [];
  for (const [value, owners] of index) {
    if (isExempt(file, value)) continue;
    // The value is one line with no quote (the generator refuses one), so a
    // delimited match is the whole literal and not a substring of a longer one.
    // A template with an interpolation composes a sentence rather than
    // restating one, and the backtick needle only matches when the sentence is
    // the whole content.
    for (const delimiter of ["'", '"', '`']) {
      const needle = `${delimiter}${value}${delimiter}`;
      let at = text.indexOf(needle);
      while (at !== -1) {
        const line = text.slice(0, at).split('\n').length;
        found.push({ line, owner: owners.join(' / '), text: needle.slice(0, 120) });
        at = text.indexOf(needle, at + needle.length);
      }
    }
  }
  return found.sort((left, right) => left.line - right.line);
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

/** `{ file, violations }` for every source file that types an owned sentence. */
export function scan(files, index, cwd = process.cwd()) {
  const offenders = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(resolve(cwd, file), 'utf8');
    } catch {
      continue;
    }
    const found = violations(text, index, file);
    if (found.length > 0) offenders.push({ file, violations: found });
  }
  return offenders;
}

export async function main({ cwd = process.cwd(), log = console.log } = {}) {
  const rows = await sources();
  const declared = declaredSources(rows);
  const index = sentenceIndex(declared);
  const offenders = scan(listedFiles(cwd, generatedFiles(rows)), index, cwd);
  if (offenders.length === 0) {
    log('Every sentence a copy source declares for the server is read from its module.');
    return 0;
  }

  for (const { file, violations: found } of offenders) {
    for (const { line, owner, text } of found) {
      log(`${file}:${line}: ${text}`);
      log(`  owned by ${owner}`);
    }
  }
  log('');
  log('A sentence the server delivers lives in its `shared/copy/<surface>.json`');
  log('source, under a `server` block; the route imports the generated module.');
  log('Add the block if the source does not declare one, run `npm run copy:generate`,');
  log('and read the words from the export instead of typing them here.');
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = await main();
}
