#!/usr/bin/env node
/**
 * Requires every absolute URL the server builds to start from the configured
 * origin (`env.origin`), never from the request (ADR-0178).
 *
 * The failure this prevents is silent by construction: a self-hosted Next server
 * builds `request.url` from the hostname and port it listens on, so behind a
 * proxy `new URL(request.url).origin` is the container's internal address. The
 * MCP discovery documents advertised `https://localhost:10000` for as long as the
 * site has been on Render, and no unit test could see it — a `NextRequest` built
 * in a test always carries a clean URL.
 *
 * So the rule is a gate rather than a review note: a fourth call site is the
 * normal way this comes back, and `npm run check:origin` is what makes it fail in
 * the pull request instead of in an MCP client six months later.
 *
 * The same gate refuses a second name for the origin: `APP_URL` and the
 * `NEXT_PUBLIC_BASE_URL` / `NEXT_PUBLIC_APP_URL` spellings are readable only
 * inside `backend/config/origin.ts`, and `NEXT_PUBLIC_SITE_URL` only by that
 * module and the build-inlined reader in `frontend/shared/constants.ts`
 * (ADR-0178). A dead spelling that no deployment sets is otherwise green.
 *
 * Usage: `npm run check:origin`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where server-side absolute URLs are decided. */
export const SCANNED_ROOTS = ['app/', 'backend/', 'shared/', 'frontend/', 'proxy.ts'];

const SCANNED_EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js'];

/** Test files describe request URLs on purpose; they are not served. */
export const EXCLUDED = ['__tests__/', '.test.', '.spec.', 'backend/config/generated/'];

/** The module that owns the origin, and the one build-inlined reader it feeds. */
const ORIGIN_OWNER = 'backend/config/origin.ts';
const INLINED_READER = 'frontend/shared/constants.ts';

export const FORBIDDEN = [
  {
    scope: 'any',
    why: 'builds an origin from the request URL (use env.origin)',
    pattern: /new\s+URL\(\s*(?:req|request|r)\s*\.\s*(?:url|nextUrl)\s*\)\s*\.\s*origin/,
  },
  {
    scope: 'any',
    why: 'reads an origin off nextUrl (use env.origin)',
    pattern: /\.nextUrl\s*\.\s*origin/,
  },
  {
    scope: 'any',
    why: 'trusts a Host header (use env.origin)',
    pattern: /\.\s*get\(\s*['"](?:host|x-forwarded-host)['"]\s*\)/,
  },
  {
    // The same defect in its other shape: `new URL('/mcp/connect', req.url)` is
    // an absolute URL to the container's own address. Route handlers never get
    // Next's relative-Location rewrite (measured: `NextResponse.redirect` out of
    // a route emits the absolute URL it was handed), so the base must be the
    // configured origin. Middleware is excluded on purpose — Next does rewrite a
    // same-origin middleware redirect to a relative Location, and `proxy.ts` plus
    // `backend/middleware/session.ts` rely on that.
    scope: 'route',
    why: 'uses the request as a URL base (use env.origin)',
    pattern: /new\s+URL\(\s*[^)]*,\s*(?:req|request|r)\s*\.\s*(?:url|nextUrl)\s*\)/,
  },
  {
    // The spellings ADR-0178 deleted. `NEXT_PUBLIC_APP_URL` was set nowhere in
    // the tree and `getBaseUrl()` silently returned an empty base on the server;
    // adding a name back is how a second origin starts.
    scope: 'any',
    why: 'names the origin with its own environment variable (use env.origin or getCanonicalOrigin)',
    pattern: /process\.env\s*\.\s*(?:NEXT_PUBLIC_APP_URL|NEXT_PUBLIC_BASE_URL|APP_URL)\b/,
    allowIn: (file) => file === ORIGIN_OWNER,
  },
  {
    // The browser-readable value is inlined at build time, so only the module
    // that normalizes it may read it; every other caller receives the origin.
    scope: 'any',
    why: 'reads NEXT_PUBLIC_SITE_URL outside the origin owner (use env.origin or getCanonicalOrigin)',
    pattern: /process\.env\s*\.\s*NEXT_PUBLIC_SITE_URL\b/,
    allowIn: (file) => file === ORIGIN_OWNER || file === INLINED_READER,
  },
];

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

/** A comment may name the pattern it forbids; it does not build a URL. */
function isComment(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
}

/** Route handlers are where Next does not rewrite a Location; the base matters there. */
const isRoute = (file) => file.startsWith('app/');

/**
 * `{ line, text, why }` for every line that derives a URL from the request.
 *
 * `file` decides which patterns apply: the request-as-base rule is a route
 * concern (see `FORBIDDEN`). It defaults to a route so the unit tests exercise
 * every pattern without naming a file.
 */
export function originLines(text, file = 'app/route.ts') {
  const patterns = FORBIDDEN.filter(
    ({ scope, allowIn }) => (scope === 'any' || isRoute(file)) && !allowIn?.(file)
  );
  const found = [];
  text.split('\n').forEach((line, index) => {
    if (isComment(line)) return;
    const hit = patterns.find(({ pattern }) => pattern.test(line));
    if (hit) found.push({ line: index + 1, text: line.trim(), why: hit.why });
  });
  return found;
}

/** `{ file, lines }` for every scanned file that contains a match. */
export function scan(files, cwd = process.cwd()) {
  const offenders = [];
  for (const file of files) {
    if (!isScanned(file)) continue;
    const text = readText(file, cwd);
    if (text === null) continue;
    const lines = originLines(text, file);
    if (lines.length > 0) offenders.push({ file, lines });
  }
  return offenders;
}

export function main({ cwd = process.cwd(), log = console.log } = {}) {
  const offenders = scan(listedFiles(cwd), cwd);

  if (offenders.length === 0) {
    log('Absolute URLs start from the configured origin everywhere.');
    return 0;
  }

  for (const { file, lines } of offenders) {
    for (const { line, text, why } of lines) {
      log(`${file}:${line}: ${why}`);
      log(`  ${text.slice(0, 120)}`);
    }
  }
  log('');
  log('Build absolute URLs from `env.origin` (ADR-0178); a request is not an origin.');
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main();
}
