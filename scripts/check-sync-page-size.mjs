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
 * route is followed through the handler it actually calls to the repository
 * pull that handler reaches, and that pull is either bounded (a `limit`/`order`
 * per `select`, page size from `shared/contracts/sync-page.ts`) or a recorded
 * exemption for the pull #2254 is converting. A new sync route's pull lands in
 * neither list and fails here, which is the point: the fifth pull must not grow
 * its own paging rule.
 *
 * The walk follows imports from the route, then traces the called controller
 * function through config and services to the repository method's name; a
 * repository merely reachable through an unrelated transitive import no longer
 * masquerades as the route's pull (#2630). Sync routes are found recursively
 * under `app/**\/api/**\/sync/route.ts`, so a nested surface like LinkSnap's
 * `/linksnap/api/links/sync` is not skipped (#2573).
 *
 * Run: `npm run check:sync-page-size`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The pulls that page. Each entry is a repository file the route must bound.
 * Add a route here only after its read carries the page size and the keyset.
 */
export const BOUNDED = {
  'backend/repositories/blogpress/posts.ts': 'blogpress',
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
export function resolveSpecifier(from, specifier, root = ROOT) {
  let base;
  if (specifier.startsWith('@/')) base = join(root, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null;

  for (const suffix of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The checkout a route belongs to: the part before its `/app/` directory. */
function rootForRoute(route) {
  const normalized = route.replace(/\\/g, '/');
  const at = normalized.indexOf('/app/');
  return at === -1 ? ROOT : resolve(normalized.slice(0, at));
}

/** Every file reachable from `seeds` by following the imports that resolve. */
export function reachableFrom(seeds, root = ROOT) {
  const seen = new Set();
  const queue = [...seeds];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORTS)) {
      const resolved = resolveSpecifier(file, match[1], root);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return seen;
}

/**
 * The methods the tree names its pull with. HabitFlow's is `getSyncData`;
 * notes/quran/spendtrack/flashcards use `getSyncSnapshot`; LinkSnap and
 * BlogPress use their tombstone-inclusive lists. A pull under another name
 * would not be seen — add it here rather than letting a new route answer an
 * unbounded set.
 */
const PULL_METHOD_NAMES = [
  'getSyncSnapshot',
  'getSyncData',
  'listByUserIdIncludingDeleted',
  'listPostsByAuthorIncludingDeleted',
];
const PULL_SIGNATURES = PULL_METHOD_NAMES.map((name) => `async ${name}(`);

/** Calls that are syntax, collections or runtime primitives, never a pull hop. */
const NOT_A_PULL_HOP = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'function',
  'return',
  'typeof',
  'await',
  'new',
  'super',
  'constructor',
  'then',
  'finally',
  'map',
  'filter',
  'find',
  'findIndex',
  'some',
  'every',
  'reduce',
  'forEach',
  'push',
  'pop',
  'shift',
  'unshift',
  'slice',
  'splice',
  'concat',
  'join',
  'split',
  'replace',
  'replaceAll',
  'trim',
  'includes',
  'indexOf',
  'startsWith',
  'endsWith',
  'toLowerCase',
  'toUpperCase',
  'hasOwn',
  'keys',
  'values',
  'entries',
  'assign',
  'freeze',
  'parse',
  'stringify',
  'safeParse',
  'String',
  'Number',
  'Boolean',
  'Array',
  'Object',
  'Date',
  'Error',
  'Promise',
  'Set',
  'Map',
  'RegExp',
  'JSON',
  'Math',
  'URL',
  'URLSearchParams',
  'Intl',
  'Buffer',
  'defineRoute',
  'toNextResponse',
  'jsonResult',
  'execute',
  'create',
  'get',
  'set',
  'has',
  'add',
  'delete',
  'update',
]);

/** The body between the braces at `open`, skipping strings and comments. */
function braceEnd(source, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      const quote = char;
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (source[index] === quote) break;
        index += 1;
      }
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** The body of a function, method or arrow method definition named `name`. */
export function functionBodyFor(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declaration = new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`);
  const declared = declaration.exec(source);
  let start = declared ? declared.index : -1;
  if (start === -1) {
    const method = new RegExp(
      `(?:^|[^\\w$.])${escaped}\\s*\\(([^)]*)\\)\\s*(?::[^{;]+)?\\{`,
      'm'
    ).exec(source);
    if (method) start = method.index;
  }
  if (start === -1) return null;
  const open = source.indexOf('{', start);
  if (open === -1) return null;
  const end = braceEnd(source, open);
  return end === -1 ? null : source.slice(open, end + 1);
}

/** The body of the pull method, braces matched, for the bounded check. */
export function pullBody(source) {
  const starts = PULL_SIGNATURES.map((signature) => source.indexOf(signature)).filter(
    (index) => index !== -1
  );
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const open = source.indexOf('{', start);
  if (open === -1) return null;
  const end = braceEnd(source, open);
  return end === -1 ? null : source.slice(open, end + 1);
}

/** The pull method names this file implements. */
function pullMethodNames(source) {
  return PULL_METHOD_NAMES.filter((name) => source.includes(`async ${name}(`));
}

/** Parse runtime named imports from one file into their resolved targets. */
function importsFor(file, root = ROOT) {
  const source = readFileSync(file, 'utf8');
  const imports = [];
  const statement = /^\s*import\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(statement)) {
    if (match[1]) continue;
    const resolved = resolveSpecifier(file, match[3], root);
    if (!resolved) continue;
    const bindings = [];
    const braces = match[2].match(/\{([\s\S]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const raw = part.trim();
        if (!raw || raw.startsWith('type ')) continue;
        const bits = raw.split(/\s+as\s+/);
        bindings.push({ imported: bits[0].trim(), local: (bits[1] ?? bits[0]).trim() });
      }
    } else {
      const clause = match[2].trim();
      if (clause && !clause.startsWith('*')) {
        bindings.push({ imported: 'default', local: clause });
      }
    }
    imports.push({ module: match[3], file: resolved, bindings });
  }
  return imports;
}

/** Every function/method name called in a body, minus runtime noise. */
function calledNamesIn(source) {
  const names = new Set();
  for (const match of source.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1];
    if (name.length < 4 || NOT_A_PULL_HOP.has(name)) continue;
    names.add(name);
  }
  return names;
}

/**
 * Names called along the route's actual handler chain. Seed from the handler
 * function the route imports (the controller function it calls), then walk the
 * definitions of called functions through controllers, config and services.
 */
function traceCalledNames(route, reachable, root = ROOT) {
  const called = new Set();
  const routeSource = readFileSync(route, 'utf8');
  const imports = importsFor(route, root);
  const controllers = imports.filter(
    (entry) => entry.file && entry.file.includes(join('backend', 'controllers'))
  );
  const seeds =
    controllers.length > 0
      ? controllers
      : imports.filter((entry) => entry.file && !entry.file.includes(join('backend', 'transport')));
  for (const entry of seeds) {
    for (const binding of entry.bindings) {
      if (binding.imported === 'default') continue;
      if (binding.imported.length < 4 || NOT_A_PULL_HOP.has(binding.imported)) continue;
      const calledLocally = new RegExp(`\\b${binding.local}\\s*\\(`).test(routeSource);
      if (calledLocally) called.add(binding.imported);
    }
  }

  const processed = new Set();
  const nonRepository = reachable.filter((file) => !file.includes(join('backend', 'repositories')));
  let changed = true;
  for (let round = 0; changed && round < 40; round += 1) {
    changed = false;
    for (const file of nonRepository) {
      const source = readFileSync(file, 'utf8');
      for (const name of [...called]) {
        const key = `${file}\0${name}`;
        if (processed.has(key)) continue;
        if (!source.includes(`${name}(`)) continue;
        const body = functionBodyFor(source, name);
        if (!body) continue;
        processed.add(key);
        changed = true;
        for (const next of calledNamesIn(body)) {
          if (!called.has(next)) {
            called.add(next);
            changed = true;
          }
        }
      }
    }
  }
  return called;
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

/** The repository files the route's handler actually reads its pull from. */
export function pullFilesFor(route, root = rootForRoute(route)) {
  const reachable = [...reachableFrom([route], root)];
  const called = traceCalledNames(route, reachable, root);
  return reachable.filter((file) => {
    if (!file.includes(join('backend', 'repositories'))) return false;
    const source = readFileSync(file, 'utf8');
    if (pullBody(source) === null) return false;
    return pullMethodNames(source).some((name) => called.has(name));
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
