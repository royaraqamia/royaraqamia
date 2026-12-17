import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { matchSurfaces, toRoute } from './check-surfaces.mjs';

/**
 * The member-read policy, checked (#2402).
 *
 * ADR-0268 says a member's screen paints its last copy and revalidates behind
 * it; the device is the first paint. That only stays true if a new screen cannot
 * quietly reintroduce the old shape — a `useEffect` on mount, a skeleton, a
 * network round trip. This check reads the tree and the policy table together:
 *
 * 1. Every surface names its read policy: `device` (with the tier and the
 *    modules that make the copy), `live` (with the reason it must not paint
 *    stale) or `none` (no member read at all).
 * 2. A `device` claim is backed by code: every listed module exists, is a
 *    client module, and actually reaches for a device copy.
 * 3. Every `useCachedRead` call site is named by a `device` row, so the hook and
 *    the table cannot drift apart.
 * 4. No route-local client module starts a read on mount unless its surface is
 *    `live`. This is the guard the issue asks for: the next screen that reads in
 *    `useEffect` fails here instead of shipping a skeleton.
 * 5. `useGatedRead` is gone; the name may not come back.
 *
 * The mount-read scan is a source heuristic, deliberately narrow: it sees a
 * `useEffect`/`useLayoutEffect` whose body calls an API read, directly or through
 * one local loader. A read reached through two levels of indirection is not
 * seen — that is what `device` modules are for.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MATRIX = join(ROOT, 'perf', 'surfaces.json');

export const TIERS = ['device', 'live', 'none'];
export const CACHES = ['snapshot', 'indexeddb', 'local-store'];

/** The symbols that prove a module keeps a device copy. */
export const DEVICE_SYMBOLS = [
  { name: 'useCachedRead', pattern: /useCachedRead\s*[<(]/ },
  { name: 'useAccountList', pattern: /useAccountList\s*[<(]/ },
  { name: 'useAccountCachedRead', pattern: /useAccountCachedRead\s*[<(]/ },
  { name: 'useAccountScreen', pattern: /useAccountScreen\s*[<(]/ },
  { name: 'useSnapshot', pattern: /useSnapshot(?:Recorder)?\s*[<(]/ },
  { name: 'usePublicSnapshot', pattern: /usePublicSnapshot(?:Recorder)?\s*[<(]/ },
  { name: 'localStorage', pattern: /\blocalStorage\b/ },
];

/** API names that read; a write (`create`, `delete`, `send`…) is not a paint. */
const READ_NAME = /^(get|list|fetch|search|read|check)[A-Z]/;

/** Blank comments and string bodies, keeping offsets so line numbers stay true. */
export function maskSource(source) {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '/' && source[index + 1] === '/') {
      let end = source.indexOf('\n', index);
      if (end < 0) end = source.length;
      out += ' '.repeat(end - index);
      index = end;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      let end = source.indexOf('*/', index + 2);
      end = end < 0 ? source.length : end + 2;
      out += ' '.repeat(end - index);
      index = end;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      const quote = char;
      let end = index + 1;
      while (end < source.length && source[end] !== quote) {
        if (source[end] === '\\') end += 1;
        end += 1;
      }
      const stop = Math.min(end + 1, source.length);
      out += quote + ' '.repeat(Math.max(0, stop - index - 2)) + quote;
      index = stop;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/** The text inside a call's parentheses, by matching them. */
function callBody(source, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === '(' || char === '{' || char === '[') depth += 1;
    else if (char === ')' || char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, index + 1);
    }
  }
  return source.slice(openIndex);
}

/** Escape a literal for a pattern: every metacharacter, not just `$`. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `name(` occurrence test that does not match `object.name(` or `othername(`. */
function calls(text, name) {
  return new RegExp(`(^|[^\\w$.])${escapeRegExp(name)}\\s*\\(`).test(text);
}

/** The module a relative or `@/frontend/ui/...` specifier names, when it exists. */
function resolveImport(fromFile, specifier, repoRoot) {
  let base;
  if (specifier.startsWith('@/')) base = join(repoRoot, specifier.slice(2));
  else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    base = resolve(dirname(fromFile), specifier);
  } else return null;

  for (const candidate of [
    `${base}.tsx`,
    `${base}.ts`,
    join(base, 'index.tsx'),
    join(base, 'index.ts'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * The mount reads a route paints through its views. Straight through the route
 * page and its private modules, following only UI imports: the state providers
 * the root layout mounts are chrome, not this route's read, and following them
 * would mark every surface.
 */
export function reachableMountReads(dir, repoRoot, maxDepth = 3) {
  const found = [];
  const seen = new Set();
  const queue = routeModules(dir).map((file) => ({ file, depth: 0 }));

  while (queue.length > 0) {
    const { file, depth } = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);

    const source = readFileSync(file, 'utf8');
    // A server page paints no read on mount, but it is how a client view is
    // reached, so imports are followed either way.
    if (isClientSource(source)) {
      for (const read of mountReads(source)) found.push({ file, ...read });
    }
    if (depth >= maxDepth) continue;

    const imports = /from\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = imports.exec(source))) {
      const specifier = match[1];
      if (!(
        specifier.startsWith('./') ||
        specifier.startsWith('../') ||
        specifier.startsWith('@/frontend/ui/')
      )) {
        continue;
      }
      const next = resolveImport(file, specifier, repoRoot);
      if (next && !next.includes(`${sep}__tests__${sep}`))
        queue.push({ file: next, depth: depth + 1 });
    }
  }
  return found;
}

/** Names imported from `@/frontend/api/**`, which are the member's reads. */
export function apiImports(source) {
  const names = new Set();
  const named = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@\/frontend\/api\//g;
  let match;
  while ((match = named.exec(source))) {
    for (const part of match[1].split(',')) {
      const local = part
        .split(/\bas\b/)
        .pop()
        .trim();
      if (local) names.add(local);
    }
  }
  const fallback = /import\s+([A-Za-z_$][\w$]*)\s+from\s*['"]@\/frontend\/api\//g;
  while ((match = fallback.exec(source))) names.add(match[1]);
  return names;
}

/** Whether a module starts a member read in a mount effect. */
export function mountReads(source) {
  const masked = maskSource(source);
  const reads = [];
  const gated = /useGatedRead\s*\(/g;
  let match;
  while ((match = gated.exec(masked))) {
    reads.push({ name: 'useGatedRead', line: lineOf(masked, match.index) });
  }

  const api = new Set([...apiImports(source)].filter((name) => READ_NAME.test(name)));
  if (api.size === 0) return reads;

  // Local functions, so an effect that calls `load()` is followed one level in.
  const locals = new Map();
  const declarations =
    /(?:function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{)|(?:const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:useCallback\s*)?(?:async\s*)?\([^)]*\)\s*=>\s*\{)/g;
  while ((match = declarations.exec(masked))) {
    const name = match[1] || match[2];
    const brace = masked.indexOf('{', match.index + match[0].length - 1);
    locals.set(name, callBody(masked, brace));
  }

  const effects = /use(?:Layout)?Effect\s*\(/g;
  while ((match = effects.exec(masked))) {
    const body = callBody(masked, masked.indexOf('(', match.index));
    const direct = [...api].filter((name) => calls(body, name));
    const found = [...direct];
    if (found.length === 0) {
      for (const [name, localBody] of locals) {
        if (!calls(body, name)) continue;
        const inner = [...api].filter((apiName) => calls(localBody, apiName));
        if (inner.length > 0) found.push(...inner);
      }
    }
    if (found.length > 0) {
      reads.push({ name: found.join(','), line: lineOf(masked, match.index) });
    }
  }
  return reads;
}

function lineOf(source, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) if (source[cursor] === '\n') line += 1;
  return line;
}

export function isClientSource(source) {
  return /^\s*['"]use client['"]/.test(source);
}

/** Every page directory under `app/`, with the route it renders. */
export function routeDirs(appDir) {
  const dirs = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (!entry.isDirectory()) continue;
      walk(full);
      if (existsSync(join(full, 'page.tsx')) || existsSync(join(full, 'page.jsx'))) {
        dirs.push({ route: toRoute(relative(appDir, full)), dir: full });
      }
    }
  };
  if (existsSync(appDir)) walk(appDir);
  return dirs;
}

/** The client modules a route owns: its own files and its private `_` folders. */
export function routeModules(dir) {
  const files = [];
  const visit = (current, base) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        // A named segment is its own route (and its own surface); only `_`
        // folders are modules this route owns.
        if (entry.name.startsWith('_')) visit(full, false);
        continue;
      }
      if (!/\.(tsx|ts)$/.test(entry.name)) continue;
      if (base || entry.name === 'page.tsx' || entry.name === 'layout.tsx') files.push(full);
    }
  };
  visit(dir, true);
  return files;
}

function deviceSymbolsIn(file) {
  const source = readFileSync(file, 'utf8');
  return DEVICE_SYMBOLS.filter((symbol) => symbol.pattern.test(source)).map(
    (symbol) => symbol.name
  );
}

/**
 * Every client module under `app/` and `frontend/` that names the hook, so a
 * device row cannot claim a module the hook does not use and the table cannot
 * miss a new one.
 */
export function cachedReadSites(repoRoot) {
  const sites = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
        // The hook's own module is the machinery the table is about, not a reader.
        if (entry.name === 'cached-read') continue;
        walk(full);
        continue;
      }
      if (!/\.(tsx|ts)$/.test(entry.name)) continue;
      const source = readFileSync(full, 'utf8');
      if (/useCachedRead\s*[<(]/.test(source)) sites.push(relative(repoRoot, full));
    }
  };
  walk(join(repoRoot, 'app'));
  walk(join(repoRoot, 'frontend'));
  return sites.sort();
}

export function validate({ matrix, repoRoot = ROOT, routes = null }) {
  const errors = [];
  const surfaces = matrix.surfaces ?? [];
  const listed = new Set();

  for (const surface of surfaces) {
    const where = `surface "${surface.id}"`;
    const policy = surface.readPolicy;
    if (!policy || typeof policy !== 'object') {
      errors.push(
        `${where}: no readPolicy — name the tier (\`device\`, \`live\`, \`none\`) and, for live, why it must not paint stale (#2402)`
      );
      continue;
    }
    if (!TIERS.includes(policy.tier)) {
      errors.push(`${where}: readPolicy.tier must be one of ${TIERS.join(', ')}`);
      continue;
    }

    if (policy.tier === 'device') {
      if (!CACHES.includes(policy.cache)) {
        errors.push(`${where}: readPolicy.cache must be one of ${CACHES.join(', ')}`);
      }
      if (!Array.isArray(policy.reads) || policy.reads.length === 0) {
        errors.push(`${where}: a device row names at least one module in readPolicy.reads`);
        continue;
      }
      for (const modulePath of policy.reads) {
        const full = join(repoRoot, modulePath);
        if (!existsSync(full)) {
          errors.push(`${where}: read module ${modulePath} does not exist`);
          continue;
        }
        const symbols = deviceSymbolsIn(full);
        if (symbols.length === 0) {
          errors.push(
            `${where}: ${modulePath} claims a device copy but names none of ${DEVICE_SYMBOLS.map(
              (symbol) => symbol.name
            ).join(', ')}`
          );
        }
        listed.add(modulePath);
      }
    }

    const liveReads = policy.liveReads;
    if (liveReads !== undefined) {
      if (typeof liveReads.reason !== 'string' || liveReads.reason.trim().length < 40) {
        errors.push(`${where}: readPolicy.liveReads names why those reads stay live`);
      }
      if (!Array.isArray(liveReads.modules) || liveReads.modules.length === 0) {
        errors.push(`${where}: readPolicy.liveReads names at least one module`);
      }
      for (const modulePath of liveReads.modules ?? []) {
        const full = join(repoRoot, modulePath);
        if (!existsSync(full)) {
          errors.push(`${where}: live read ${modulePath} does not exist`);
          continue;
        }
        if (mountReads(readFileSync(full, 'utf8')).length === 0) {
          errors.push(
            `${where}: ${modulePath} is listed as a live mount read but no longer starts one — drop the row`
          );
        }
      }
    }

    if (policy.tier === 'live') {
      if (typeof policy.reason !== 'string' || policy.reason.trim().length < 40) {
        errors.push(`${where}: a live read names why it must not paint stale (readPolicy.reason)`);
      }
      if (Array.isArray(policy.reads) && policy.reads.length > 0) {
        for (const modulePath of policy.reads) listed.add(modulePath);
      }
    }

    if (policy.tier === 'none') {
      if (typeof policy.reason === 'string' && policy.reason.trim().length > 0) {
        errors.push(`${where}: a none row has no read; use \`live\` to name a reason`);
      }
      if (Array.isArray(policy.reads) && policy.reads.length > 0) {
        errors.push(`${where}: a none row lists read modules`);
      }
    }
  }

  for (const modulePath of cachedReadSites(repoRoot)) {
    if (!listed.has(modulePath)) {
      errors.push(
        `${modulePath} calls useCachedRead but no device surface lists it in readPolicy.reads — the table and the code disagree (#2402)`
      );
    }
  }

  const scanned = routes ?? routeDirs(join(repoRoot, 'app'));
  for (const { route, dir } of scanned) {
    const [surface] = matchSurfaces(route, surfaces);
    if (!surface) continue; // check-surfaces reports the uncovered route.
    const tier = surface.readPolicy?.tier;
    const reads = surface.readPolicy?.reads ?? [];
    const liveModules = surface.readPolicy?.liveReads?.modules ?? [];
    for (const { file, name, line } of reachableMountReads(dir, repoRoot)) {
      const modulePath = relative(repoRoot, file);
      if (tier === 'live' || reads.includes(modulePath) || liveModules.includes(modulePath)) {
        continue;
      }
      errors.push(
        `${modulePath}:${line} reads ${name} on mount — move it to useCachedRead or give surface "${surface.id}" a live policy with the reason (ADR-0268, #2402)`
      );
    }
  }

  return errors;
}

/** The hook the policy replaced may not come back anywhere. */
export function gatedReadSites(repoRoot = ROOT) {
  const sites = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
        walk(full);
        continue;
      }
      if (!/\.(tsx|ts)$/.test(entry.name)) continue;
      if (/useGatedRead/.test(readFileSync(full, 'utf8'))) sites.push(relative(repoRoot, full));
    }
  };
  walk(join(repoRoot, 'app'));
  walk(join(repoRoot, 'frontend'));
  return sites.sort();
}

export function main() {
  if (!existsSync(MATRIX)) {
    console.error('✗ perf/surfaces.json is missing');
    return 1;
  }
  const matrix = JSON.parse(readFileSync(MATRIX, 'utf8'));
  const errors = validate({ matrix });

  for (const site of gatedReadSites()) {
    errors.push(
      `${site}: useGatedRead is gone — a member read goes through useCachedRead (ADR-0268, #2402)`
    );
  }

  if (errors.length > 0) {
    for (const error of errors) console.error(`✗ ${error}`);
    return 1;
  }

  const device = (matrix.surfaces ?? []).filter(
    (surface) => surface.readPolicy?.tier === 'device'
  ).length;
  const live = (matrix.surfaces ?? []).filter(
    (surface) => surface.readPolicy?.tier === 'live'
  ).length;
  console.log(`  ✓ ${matrix.surfaces.length} surfaces: ${device} device, ${live} live`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
