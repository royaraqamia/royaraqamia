import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Every `GET <app>/api/sync` answers one bounded page, not the whole store (#2359).
 *
 * A pull whose repository runs `select('*')` with no `limit` and no `order`
 * sends every row the member owns, and the product caps are the only ceiling:
 * a Pro flashcards deck is 10,000 cards of up to 10,000 characters a side. The
 * client then cannot page it, cannot resume it, and re-reads it whole whenever
 * its cursor is held back — the finding in #2359.
 *
 * The rule is per repository, because that is where the read is written: every
 * repository a sync route reaches that implements `async getSyncSnapshot(` is
 * either bounded (a `limit`/`order` per `select`, page size from
 * `shared/contracts/sync-page.ts`) or a recorded exemption for the pull #2254
 * is converting. A new sync route's pull lands in neither list and fails here,
 * which is the point: the fifth pull must not grow its own paging rule.
 *
 * The walk follows imports from the route, so it does not depend on file names:
 * a route that reaches its repository through the controller and the config is
 * found exactly as one that imports it directly. Sync routes are found
 * recursively under `app/**\/api/**\/sync/route.ts`, so a nested surface like
 * LinkSnap's `/linksnap/api/links/sync` is not skipped (#2573).
 *
 * Run: `npm run check:sync-page-size`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The pulls that page. Each entry is a repository file the route must bound.
 * Add a route here only after its read carries the page size and the keyset.
 */
export const BOUNDED = {
  'backend/repositories/flashcards/index.ts': 'flashcards',
  'backend/repositories/linksnap/supabase-short-link.ts': 'linksnap',
};

/**
 * The pulls #2254 is converting, with the reason they are not paged yet. The
 * list is the debt, not a precedent: nothing new may be added without a page.
 */
export const EXEMPT = {
  'backend/repositories/habitflow/supabase-repository.ts': '#2254',
  'backend/repositories/notes/index.ts': '#2254',
  'backend/repositories/quran/index.ts': '#2254',
  'backend/repositories/spendtrack/index.ts': '#2254',
};

const IMPORTS = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;

/** `@/x` is the repository root, `./x` is relative to the importing file. */
export function resolveSpecifier(from, specifier) {
  let base;
  if (specifier.startsWith('@/')) base = join(ROOT, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null;

  for (const suffix of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every file reachable from `seeds` by following the imports that resolve. */
export function reachableFrom(seeds) {
  const seen = new Set();
  const queue = [...seeds];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORTS)) {
      const resolved = resolveSpecifier(file, match[1]);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return seen;
}

/**
 * The methods the tree names its pull with. HabitFlow's is `getSyncData`; the
 * rest are `getSyncSnapshot`. A pull under a third name would not be seen — add
 * it here rather than letting a new route answer an unbounded set.
 */
const PULL_SIGNATURES = [
  'async getSyncSnapshot(',
  'async getSyncData(',
  'async listByUserIdIncludingDeleted(',
];

/** The body of the pull method, braces matched, for the bounded check. */
export function pullBody(source) {
  const start = PULL_SIGNATURES.map((signature) => source.indexOf(signature)).find(
    (index) => index !== -1
  );
  if (start === undefined) return null;
  const open = source.indexOf('{', start);
  if (open === -1) return null;

  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return null;
}

const occurrences = (text, needle) => text.split(needle).length - 1;

/**
 * Why a pull body is not bounded, or `null` when it is.
 *
 * A `select` is the read; each one needs its own `limit` and `order`. The page
 * size is required by name so a second pull cannot copy the number.
 */
export function unboundedReason(source) {
  const body = pullBody(source);
  if (body === null) return 'the pull method the check knows is not in this file';
  if (!source.includes('SYNC_PAGE_SIZE')) {
    return 'the page size is not `SYNC_PAGE_SIZE` from shared/contracts/sync-page.ts';
  }

  const selects = occurrences(body, '.select(');
  if (selects === 0) return 'the pull no longer reads with `.select(`; update this check';
  if (occurrences(body, '.limit(') < selects) {
    return 'a `.select(` in the pull has no `.limit(` — the page is unbounded';
  }
  if (occurrences(body, '.order(') < selects) {
    return 'a `.select(` in the pull has no `.order(` — the page cannot be resumed';
  }
  return null;
}

/**
 * Every `app/**\/api/**\/sync/route.ts` in the tree, relative to the root.
 * Recursive on purpose: LinkSnap's pull sits one level deeper than the
 * `app/<surface>/api/sync/route.ts` shape this check used to enumerate.
 */
export function syncRoutes(root = ROOT) {
  const app = join(root, 'app');
  const routes = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name !== 'route.ts') continue;
      const relativePath = relative(app, full).replace(/\\/g, '/');
      if (/(^|\/)api\/(?:.+\/)?sync\/route\.ts$/.test(relativePath)) routes.push(full);
    }
  };
  if (existsSync(app)) walk(app);
  return routes.sort();
}

/** The repository files one route reaches that implement a pull. */
export function pullFilesFor(route) {
  return [...reachableFrom([route])].filter((file) => {
    if (!file.includes(join('backend', 'repositories'))) return false;
    return pullBody(readFileSync(file, 'utf8')) !== null;
  });
}

function main() {
  const findings = [];
  const bounded = new Set();
  const exempt = [];

  for (const route of syncRoutes()) {
    const label = relative(ROOT, route).replace(/\\/g, '/');
    const pulls = pullFilesFor(route);
    if (pulls.length === 0) {
      findings.push({
        route: label,
        file: null,
        reason: `no pull method was reached through the imports (${PULL_SIGNATURES.join(', ')})`,
      });
      continue;
    }

    for (const file of pulls) {
      const key = relative(ROOT, file).replace(/\\/g, '/');
      const source = readFileSync(file, 'utf8');

      if (Object.hasOwn(BOUNDED, key)) {
        const reason = unboundedReason(source);
        if (reason) findings.push({ route: label, file: key, reason });
        else bounded.add(BOUNDED[key]);
        continue;
      }
      if (Object.hasOwn(EXEMPT, key)) {
        exempt.push({ route: label, file: key, issue: EXEMPT[key] });
        continue;
      }
      findings.push({
        route: label,
        file: key,
        reason: 'a pull that is neither paged nor a recorded exemption',
      });
    }
  }

  if (findings.length > 0) {
    console.error(
      `✗ sync-page-size: ${findings.length} pull(s) answer an unbounded set (#2359).\n` +
        `  A local-first pull sends one page of SYNC_PAGE_SIZE rows ordered by\n` +
        `  (server_updated_at, id), plus the cursor that resumes after the last one;\n` +
        `  the client follows it until the response says there is nothing more.\n`
    );
    for (const finding of findings) {
      console.error(`  ${finding.route} → ${finding.file ?? '(no repository)'}`);
      console.error(`    ${finding.reason}`);
    }
    process.exitCode = 1;
    return;
  }

  if (exempt.length > 0) {
    const files = [...new Set(exempt.map((entry) => entry.file))];
    console.log(
      `• sync-page-size: ${files.length} pull(s) still unpaged by exemption (${files
        .map((file) => `${file} → ${EXEMPT[file]}`)
        .join(', ')})`
    );
  }
  console.log(
    `✓ sync-page-size: ${bounded.size} sync route pull(s) are bounded and keyset-ordered ` +
      `(${[...bounded].sort().join(', ')})`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
