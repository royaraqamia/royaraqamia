#!/usr/bin/env node
/**
 * Requires every 401/403 refusal to come from `backend/transport/refusal.ts`.
 *
 * The refusal used to be typed at 97 call sites across 38 files, in two body
 * shapes and five spellings of one sentence — the shadda variant nobody
 * compared, an English `unauthorized`, and a transport 401 and 403 whose bodies
 * were byte-identical (#2360). Unifying the sentence once would not have held:
 * the next controller would type it again, because nothing refused it.
 *
 * So this gate refuses two things anywhere in `backend/` and `app/`:
 *
 *   1. an inline `jsonResult(401, …)` or `jsonResult(403, …)` — the status and
 *      the body belong to the module, so a route calls `unauthorized()` or
 *      `forbidden()` (or `rateLimited()`, whose 429 shares the envelope);
 *   2. a refusal sentence hand-typed into an `error` field — the words live in
 *      `shared/copy/http-refusal.json`, and `check:copy` holds that source.
 *
 * Two files are exempt, each for a reason:
 *
 *   - `backend/transport/refusal.ts` (and its generated copy module) is the
 *     owner the rest must call;
 *   - `backend/middleware/mcp-auth.ts` answers the MCP OAuth challenge, whose
 *     `error: 'unauthorized'` is RFC 9728's error code beside a
 *     `WWW-Authenticate` header, not this envelope (the MCP OAuth flow is out
 *     of this decision's scope).
 *
 * Usage: `npm run check:refusals`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The module that owns the refusal. */
export const OWNER = 'backend/transport/refusal.ts';

/** Exempt by path: the owner, its generated words, and the OAuth challenge. */
export const EXEMPT = [
  OWNER,
  'backend/transport/refusal-copy.ts',
  'backend/middleware/mcp-auth.ts',
];

/**
 * The sentences the module owns. Written twice on purpose: the NFC spelling and
 * the shadda one the old copies carried, so a reintroduced spelling fails here
 * rather than sitting in a body `check:arabic` accepts.
 */
const SENTENCES = ['غير مصرح', 'غير مصرّح', 'طلب غير مسموح'];

/** An inline refusal: the helper owns the status, the shape and the words. */
const INLINE_REFUSAL = /\bjsonResult\(\s*(?:401|403)\b/;

/** A refusal sentence typed into a body field instead of read from the copy. */
const HAND_TYPED_SENTENCE = new RegExp(
  `\\berror\\s*:\\s*['"](?:${SENTENCES.join('|')}|unauthorized)['"]`
);

export const isExempt = (file) => EXEMPT.includes(file);

/** `{ line, text, rule }` for every refusal rule the file breaks. */
export function violations(text) {
  const found = [];
  text.split('\n').forEach((line, index) => {
    if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//')) return;
    if (INLINE_REFUSAL.test(line)) {
      found.push({
        line: index + 1,
        rule: 'inline-refusal',
        text: line.trim(),
      });
      return;
    }
    if (HAND_TYPED_SENTENCE.test(line)) {
      found.push({
        line: index + 1,
        rule: 'hand-typed-sentence',
        text: line.trim(),
      });
    }
  });
  return found;
}

/** Tracked and untracked-not-ignored TypeScript under the two source roots. */
export function listedFiles(cwd = process.cwd()) {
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
    .filter((file) => file.startsWith('backend/') || file.startsWith('app/'))
    .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
    .filter((file) => !file.includes('/__tests__/'))
    .filter((file) => !isExempt(file));
}

/** `{ file, violations }` for every source file that breaks a rule. */
export function scan(files, cwd = process.cwd()) {
  const offenders = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(resolve(cwd, file), 'utf8');
    } catch {
      continue;
    }
    const found = violations(text);
    if (found.length > 0) offenders.push({ file, violations: found });
  }
  return offenders;
}

export function main({ cwd = process.cwd(), log = console.log } = {}) {
  const offenders = scan(listedFiles(cwd), cwd);
  if (offenders.length === 0) {
    log('Every 401/403 refusal comes from backend/transport/refusal.ts.');
    return 0;
  }

  for (const { file, violations: found } of offenders) {
    for (const { line, rule, text } of found) {
      log(`${file}:${line}: ${rule}: ${text.slice(0, 120)}`);
    }
  }
  log('');
  log('A 401 answers with `unauthorized()` and a 403 with `forbidden()` from');
  log(`\`${OWNER}\`; the sentences live in \`shared/copy/http-refusal.json\`.`);
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main();
}
