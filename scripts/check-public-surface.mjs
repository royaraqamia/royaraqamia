import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stripComments } from './check-surfaces.mjs';

/**
 * Who may call each API route, and where the policy is installed (#2462, #2470).
 *
 * There are two kinds of route file, and the gate treats them differently.
 *
 * **A descriptor route** declares its policy once, as the literal first argument
 * of `defineRoute` (`backend/transport/route.ts`). The seam installs the
 * credential door, the ceiling (before the body), the bounded body read and the
 * closed report, so the four facts in that object are the code's own facts. The
 * gate parses the literal and renders the row from it; `--write` rewrites
 * `security/api-surface.json`, and `--check` fails a row that is not a fresh
 * render. A fact the parser cannot read (behind a variable, not a string
 * literal) fails, and so does a migrated route that still reads its own body,
 * applies its own guard or limiter, or reports its own outcome.
 *
 * **A legacy route** still exports a raw `GET`/`POST` and is listed in
 * `security/api-surface-exemptions.json` with a date and a group reason. Its row
 * is hand-written and verified against the handler by the seven questions below.
 * The list may only shrink: a migrated route that is still listed fails, a
 * group that matches no route fails, and the file fails once its expiry passes.
 *
 * `security/api-surface.json` is the manifest: one row per
 * `app/**\/route.ts`, carrying who may call it, whether a ceiling runs, what
 * the request body is, and whether the handler reports its outcome. A legacy row
 * also names the module that applies the guard, the ceiling or the report
 * (`whoAt`, `limiterAt`, `telemetryAt`), because those live further than one hop
 * on real routes: the ceiling for `POST /api/certificates/verify` is four modules
 * deep, inside a service the controller reaches through a factory, and
 * `deps.checkRateLimit` is injected. A call graph cannot prove that edge, so the
 * check verifies the part that is deterministic — the named module is on the
 * route's import chain and still applies the symbol — and the row records the
 * decision a person made. A descriptor row needs none of that: the seam runs it.
 *
 * The seven legacy questions, all from the working tree, with no build:
 *
 * 1. Does every route have a row, and does every row name a file that still
 *    exists? A new route lands with its row (or its descriptor); a deleted one
 *    drops it.
 * 2. Does a `public` row really have no identity read? The route's exported
 *    methods are followed into the declarations they call (and those modules'
 *    own helpers), so a row cannot claim public while its controller resolves
 *    a session — the failure a per-file grep cannot see.
 * 3. Does a `member`/`admin`/`token` row name a module that applies that guard,
 *    and is that module reachable from the route's imports?
 * 4. Does the declared limiter match the code in both directions? A row that
 *    names a kind must point at a module that calls `checkRateLimit*`, and a
 *    row that says `none` must have none on the chain it can see — `none` is a
 *    reviewed statement, so drift in either direction fails.
 * 5. Does the declared body match how the file reads it?
 * 6. Does a `json`/`multipart` row bound its read? The multipart reader counts
 *    bytes off the stream; a JSON route reads through `readJsonWithin` only once
 *    it is behind a descriptor, so the remaining unbounded reads are a dated
 *    ratchet: listed exactly, and an entry that becomes bounded comes off it.
 * 7. Does `telemetry: outcome` name the module that reports a closed outcome
 *    (ADR-0276), and does `none` keep its chain free of one?
 *
 * A duplicate key in the manifest is invisible to `JSON.parse` (last one wins),
 * so the raw text is checked too.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = join(ROOT, 'security', 'api-surface.json');

export const WHO = ['public', 'member', 'admin', 'token'];
export const LIMITERS = ['ip', 'subject', 'ip+code', 'none'];
export const BODIES = ['json', 'none', 'multipart'];
export const TELEMETRY = ['outcome', 'none'];

/**
 * The symbols that establish each credential. `member` includes the identity
 * reads as well as the seam: `/api/notifications` answers an anonymous caller
 * with an empty list, but its body is still the caller's, so the row says
 * `member` and names the controller that reads the session.
 */
export const GUARD_SYMBOLS = {
  admin: ['withAdminUser'],
  member: [
    'withAuthenticatedUser',
    'withAuthenticatedStream',
    'withSessionOrBearerUser',
    'resolveBearerOrSessionUser',
    'withBearerUser',
  ],
  token: [
    'withKeyboardCredential',
    'withRunner',
    'authenticateMcpRequest',
    'extractBearerToken',
    'isCronAuthorized',
    'hasValidSyncToken',
    'bearerToken',
    'isPublicMcpRequest',
  ],
};

/** The verifier's ceiling is `deps.checkRateLimit`; the seam's is `checkRateLimitApi`. */
const LIMITER_CALL = /\bcheckRateLimit\w*\s*\(/;

/**
 * An `extra` bag is the shape ADR-0276 removed: it carries whatever the caller
 * put together, and the certificate verifier was shipping the code and the
 * visitor's IP that way. A report with one is not a closed outcome, so a
 * `telemetry: outcome` row cannot point at it.
 */
const EXTRA_BAG = /\bextra\s*:/;

/** The text of a balanced `(...)` call starting at `open`, string-aware. */
function callArguments(text, open) {
  let depth = 0;
  let quote = null;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open, index + 1);
    }
  }
  return text.slice(open);
}

/**
 * Whether a handler reports an outcome that is a closed shape. Two shapes
 * count: a `captureMessage` whose payload carries no `extra` bag, and a
 * `report({ kind })` closed event — the verifier's injected reporter, which is
 * the shape ADR-0276 asks for. `captureException` is an error, not an outcome,
 * and a domain method that happens to be called `report(...)` is not one either.
 */
export function reportsClosedOutcome(text) {
  const source = stripComments(text);
  if (/\.?report\s*\(\s*\{[^}]*\bkind\s*:/.test(source)) return true;

  for (const match of source.matchAll(/\bcaptureMessage\s*\(/g)) {
    const open = match.index + match[0].length - 1;
    if (!EXTRA_BAG.test(callArguments(source, open))) return true;
  }
  return false;
}

/**
 * An operator token compared straight from the environment, rather than through
 * a named guard: `env.pushWebhookToken` (`backend/controllers/push.ts`) and
 * `process.env.MCP_CATALOG_AGENT_TOKEN`
 * (`backend/controllers/mcp-catalog-agent.ts`) are both credentials.
 */
const TOKEN_SECRET = /\b(?:env\.\w*(?:token|secret)\w*|process\.env\.\w*(?:TOKEN|SECRET)\w*)\b/i;

/**
 * An identity read that refuses a guest is a member guard even without the
 * seam: `registerDeviceToken` calls `getAuthUser()` and answers `unauthorized()`
 * when it returns nobody, which a guest meets. A read that answers empty
 * instead (`/api/notifications`) stays public.
 */
const IDENTITY_READ = /\b(?:getAuthUser|getOptionalUser)\s*\(/;
const REFUSAL = /\b(?:unauthorized|forbidden)\s*\(/;

/** A bounded body read that refuses past a ceiling before it parses. */
const BOUNDED_READ = /\bread(?:Multipart|Json)Within\s*\(/;

const callPattern = (symbol) => new RegExp(`\\b${symbol}\\s*\\(`);

/** Every route file under `app`, as repo-relative paths. */
export function apiRoutes(root = ROOT) {
  const appDir = join(root, 'app');
  if (!existsSync(appDir)) return [];
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') out.push(relative(root, full).replaceAll('\\', '/'));
    }
  };
  walk(appDir);
  return out.sort();
}

/** Resolve one import specifier to a repo-relative file, or `null` for a package. */
export function resolveSpecifier(spec, fromFile, root = ROOT) {
  let base;
  if (spec.startsWith('@/')) base = join(root, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(join(root, fromFile)), spec);
  else return null;

  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]) {
    if (existsSync(candidate)) return relative(root, candidate).replaceAll('\\', '/');
  }
  return null;
}

const sourceCache = new Map();
function source(file, root) {
  const key = `${root}\0${file}`;
  if (!sourceCache.has(key)) {
    const full = join(root, file);
    sourceCache.set(key, existsSync(full) ? readFileSync(full, 'utf8') : '');
  }
  return sourceCache.get(key);
}

/** The repo-relative files a module imports, resolved. */
function importsOf(file, root) {
  const raw = source(file, root);
  const specs = [
    ...raw.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ...raw.matchAll(/import\s+['"]([^'"]+)['"]/g),
  ].map((match) => match[1]);

  const files = new Set();
  for (const spec of specs) {
    const resolved = resolveSpecifier(spec, file, root);
    if (resolved) files.add(resolved);
  }
  return [...files];
}

const reachCache = new Map();
/** Every module reachable from `file` through its imports (cycle-safe). */
export function reachableFrom(file, root = ROOT) {
  const key = `${root}\0${file}`;
  if (reachCache.has(key)) return reachCache.get(key);

  const seen = new Set();
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...importsOf(current, root));
  }
  seen.delete(file);
  reachCache.set(key, seen);
  return seen;
}

/** The nearest module reachable from `file` that applies one of `symbols`. */
export function siteOf(file, symbols, root = ROOT) {
  const pattern = new RegExp(`\\b(?:${symbols.join('|')})\\s*\\(`);
  const reachable = reachableFrom(file, root);
  // The route's own file first, then the closest module by import distance.
  const candidates = [file, ...reachable];
  const distance = importDistances(file, root);
  candidates.sort((a, b) => (distance.get(a) ?? Infinity) - (distance.get(b) ?? Infinity));
  for (const candidate of candidates) {
    if (pattern.test(stripComments(source(candidate, root)))) return candidate;
  }
  return null;
}

const distanceCache = new Map();
/** BFS depth of every module reachable from `file`, for "nearest site" ordering. */
function importDistances(file, root) {
  const key = `${root}\0${file}`;
  if (distanceCache.has(key)) return distanceCache.get(key);

  const distance = new Map([[file, 0]]);
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of importsOf(current, root)) {
      if (distance.has(next)) continue;
      distance.set(next, distance.get(current) + 1);
      queue.push(next);
    }
  }
  distanceCache.set(key, distance);
  return distance;
}

const declarationCache = new Map();
/** Every top-level declaration in a module: name → source block. */
export function declarationsOf(file, root = ROOT) {
  const key = `${root}\0${file}`;
  if (declarationCache.has(key)) return declarationCache.get(key);

  const raw = source(file, root);
  const heads = [
    ...raw.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*[:=])/gm),
  ];
  const blocks = new Map();
  heads.forEach((head, index) => {
    const end = index + 1 < heads.length ? heads[index + 1].index : raw.length;
    blocks.set(head[1] ?? head[2], raw.slice(head.index, end));
  });
  declarationCache.set(key, blocks);
  return blocks;
}

/** A module's declarations reachable from `names` through same-module calls, in call order. */
function closureParts(file, names, root) {
  const blocks = declarationsOf(file, root);
  const seen = new Set();
  const queue = [...names];
  const parts = [];
  while (queue.length > 0) {
    const name = queue.pop();
    if (seen.has(name)) continue;
    const block = blocks.get(name);
    if (!block) continue;
    seen.add(name);
    parts.push({ file, text: block });
    for (const other of blocks.keys()) {
      if (other !== name && callPattern(other).test(block)) queue.push(other);
    }
  }
  return parts;
}

/**
 * Each exported method of a route, with the declarations it reaches: the method
 * itself, each imported declaration it calls, then those modules' own helpers.
 * This is the reach a reviewer can see from the route, and the scope every
 * `who`/`telemetry` claim is verified against — a controller that resolves a
 * session cannot hide behind the pass-through line.
 */
export function methodParts(file, root = ROOT) {
  const raw = source(file, root);
  const imported = namedImports(file, root);
  const methods = [...raw.matchAll(/^export\s+(?:async\s+)?function\s+(\w+)/gm)];

  return methods.map((method, index) => {
    const end = index + 1 < methods.length ? methods[index + 1].index : raw.length;
    const block = raw.slice(method.index, end).split(/^export const config/m)[0];
    const parts = [{ file, text: block }];

    const called = new Map();
    for (const [local, info] of imported) {
      if (!callPattern(local).test(block)) continue;
      const names = called.get(info.file) ?? [];
      names.push(info.imported);
      called.set(info.file, names);
    }
    for (const [target, names] of called) {
      for (const part of closureParts(target, names, root)) parts.push(part);
    }

    return { method: method[1], parts };
  });
}

/** Every part of every method, flattened. */
export function handlerParts(file, root = ROOT) {
  return methodParts(file, root).flatMap((method) => method.parts);
}

/** The joined, comment-stripped source those declarations reach. */
export function handlerText(file, root = ROOT) {
  return stripComments(
    handlerParts(file, root)
      .map((part) => part.text)
      .join('\n')
  );
}

/** The first guard a list of parts applies, with the module that applies it. */
function readIn(parts, root) {
  for (const kind of ['admin', 'token', 'member']) {
    for (const symbol of GUARD_SYMBOLS[kind]) {
      const site = parts.find((part) => callPattern(symbol).test(stripComments(part.text)));
      if (site) return { kind, symbol, file: site.file };
    }
    if (kind === 'token') {
      const site = parts.find((part) => TOKEN_SECRET.test(stripComments(part.text)));
      if (site) return { kind, symbol: 'env token', file: site.file };
    }
    if (kind === 'member') {
      const site = parts.find((part) => {
        const text = stripComments(part.text);
        return IDENTITY_READ.test(text) && REFUSAL.test(text);
      });
      if (site) return { kind, symbol: 'identity + refusal', file: site.file };
    }
  }
  return null;
}

/**
 * The weakest credential any exported method accepts, which is who can reach
 * the file: a file whose `GET` is public and whose `POST` is admin is a public
 * surface with an admin door, and reading it as admin would hide it from the
 * public rules.
 */
export function weakestWho(file, root = ROOT) {
  const reads = methodParts(file, root).map((method) => readIn(method.parts, root));
  if (reads.some((read) => read === null)) return 'public';
  if (reads.some((read) => read.kind === 'token')) return 'token';
  if (reads.some((read) => read.kind === 'member')) return 'member';
  return 'admin';
}

/** The module that applies the guard for the weakest method that needs one. */
export function whoSite(file, root = ROOT) {
  const who = weakestWho(file, root);
  if (who === 'public') return null;
  const reads = methodParts(file, root)
    .map((method) => readIn(method.parts, root))
    .filter((read) => read && read.kind === who);
  return reads[0]?.file ?? null;
}

/** The first guard a route's handler applies, with the module that applies it. */
export function identityRead(file, root = ROOT) {
  return readIn(handlerParts(file, root), root);
}

/** Named imports of a module: local name → { file, imported }. */
function namedImports(file, root) {
  const raw = source(file, root);
  const map = new Map();
  for (const match of raw.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g)) {
    const target = resolveSpecifier(match[2], file, root);
    if (!target) continue;
    for (const part of match[1].split(',')) {
      const [name, alias] = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/);
      if (name) map.set(alias ?? name, { file: target, imported: name });
    }
  }
  for (const match of raw.matchAll(/import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g)) {
    const target = resolveSpecifier(match[2], file, root);
    if (target) map.set(match[1], { file: target, imported: 'default' });
  }
  return map;
}

/** How a route file reads its body, as the manifest spells it. */
export function bodyKind(file, root = ROOT) {
  const raw = stripComments(source(file, root));
  if (/\breadMultipartWithin\s*\(|\b(?:req|request)\.formData\s*\(/.test(raw)) return 'multipart';
  // `NextResponse.json(...)` is a write, not a read; only the request methods count.
  if (/\breadJsonWithin\s*\(|\b(?:req|request)\.(?:json|text)\s*\(/.test(raw)) return 'json';
  return 'none';
}

/** Whether `file` is the route itself or one it imports. */
function onPath(route, file, root) {
  return file === route || reachableFrom(route, root).has(file);
}

/** Whether the route's read is bounded before the body is resident. */
export function bodyBounded(file, root = ROOT) {
  return BOUNDED_READ.test(stripComments(source(file, root)));
}

/** Whether a module applies a guard of a kind. */
function appliesGuard(file, kind, root) {
  if (!file || !existsSync(join(root, file))) return false;
  const raw = stripComments(source(file, root));
  const named = GUARD_SYMBOLS[kind].some((symbol) => callPattern(symbol).test(raw));
  if (kind === 'token') return named || TOKEN_SECRET.test(raw);
  if (kind === 'member' && IDENTITY_READ.test(raw) && REFUSAL.test(raw)) return true;
  return named;
}

/** The module whose declarations report a closed outcome, or `null`. */
export function telemetrySite(file, root = ROOT) {
  const site = handlerParts(file, root).find((part) => reportsClosedOutcome(part.text));
  return site?.file ?? null;
}

/** Duplicate route keys, which `JSON.parse` silently collapses. */
function duplicateRows(raw) {
  const seen = new Map();
  for (const [, key] of raw.matchAll(/"((?:app\/)[^"]+\/route\.ts)"\s*:/g)) {
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([key]) => key);
}

function checkRow(route, row, root, errors) {
  const where = `row ${route}`;
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    errors.push(`${where}: must be an object`);
    return;
  }
  if (!WHO.includes(row.who)) {
    errors.push(`${where}: who must be one of ${WHO.join(', ')}`);
    return;
  }

  const body = bodyKind(route, root);
  if (!BODIES.includes(row.body)) {
    errors.push(`${where}: body must be one of ${BODIES.join(', ')}`);
  } else if (row.body !== body) {
    errors.push(
      `${where}: says body: ${row.body}, but the file reads ${body} — a claim the handler does not match`
    );
  }

  if (row.who === 'public') {
    if (row.whoAt) {
      errors.push(`${where}: who: public with whoAt — a public route has no guard to point at`);
    }
    const weakest = weakestWho(route, root);
    if (weakest !== 'public') {
      errors.push(
        `${where}: says who: public, but every exported method requires ${weakest} — a guest is refused, so the row is wrong`
      );
    }
  } else {
    if (typeof row.whoAt !== 'string' || row.whoAt.length === 0) {
      errors.push(`${where}: who: ${row.who} needs whoAt naming the module that applies the guard`);
    } else if (!onPath(route, row.whoAt, root)) {
      errors.push(
        `${where}: whoAt ${row.whoAt} is not imported by the route — the guard is not on this path`
      );
    } else if (weakestWho(route, root) !== row.who) {
      errors.push(
        `${where}: says who: ${row.who}, but its weakest method is ${weakestWho(route, root)} — record who can actually reach the file`
      );
    } else if (!appliesGuard(row.whoAt, row.who, root)) {
      errors.push(
        `${where}: whoAt ${row.whoAt} applies no ${row.who} guard — the row claims a guard the module does not have`
      );
    }
  }

  if (!LIMITERS.includes(row.limiter)) {
    errors.push(`${where}: limiter must be one of ${LIMITERS.join(', ')}`);
  } else if (row.limiter === 'none') {
    if (row.limiterAt) {
      errors.push(`${where}: limiter: none with limiterAt — say which it is`);
    }
    if (LIMITER_CALL.test(handlerText(route, root))) {
      errors.push(
        `${where}: says limiter: none, but its handler calls a limiter — name the kind and the site`
      );
    }
  } else {
    if (typeof row.limiterAt !== 'string' || row.limiterAt.length === 0) {
      errors.push(
        `${where}: limiter: ${row.limiter} needs limiterAt naming the module that runs it`
      );
    } else if (!onPath(route, row.limiterAt, root)) {
      errors.push(`${where}: limiterAt ${row.limiterAt} is not imported by the route`);
    } else if (!LIMITER_CALL.test(stripComments(source(row.limiterAt, root)))) {
      errors.push(`${where}: limiterAt ${row.limiterAt} calls no limiter`);
    }
  }

  if (!TELEMETRY.includes(row.telemetry)) {
    errors.push(`${where}: telemetry must be one of ${TELEMETRY.join(', ')}`);
  } else if (row.telemetry === 'none') {
    if (row.telemetryAt) {
      errors.push(`${where}: telemetry: none with telemetryAt — say which it is`);
    }
  } else {
    if (typeof row.telemetryAt !== 'string' || row.telemetryAt.length === 0) {
      errors.push(`${where}: telemetry: outcome needs telemetryAt naming the reporting module`);
    } else if (!onPath(route, row.telemetryAt, root)) {
      errors.push(`${where}: telemetryAt ${row.telemetryAt} is not imported by the route`);
    } else if (!reportsClosedOutcome(source(row.telemetryAt, root))) {
      errors.push(
        `${where}: telemetryAt ${row.telemetryAt} reports no closed outcome — a report with an extra bag is not one (ADR-0276)`
      );
    }
  }
}

/**
 * The ratchet for #2101: the routes that still read a JSON body without a
 * bound, listed exactly. A new one fails; an entry that became bounded fails
 * until it is removed, so the list can only shrink.
 */
function checkUnbounded(manifest, rows, root, errors, boundedRoutes = new Set()) {
  const listed = new Set(manifest.unbounded?.routes ?? []);
  if (listed.size > 0 && !manifest.unbounded?.issue) {
    errors.push(
      'unbounded: routes are listed but no issue is named — the ratchet has to point at one'
    );
  }

  for (const route of Object.keys(rows)) {
    if (!existsSync(join(root, route))) continue;
    const kind = bodyKind(route, root);
    const bounded = bodyBounded(route, root) || boundedRoutes.has(route);
    const needsBound = kind === 'json' && !bounded;
    const multipartUnbounded = kind === 'multipart' && !bounded;
    const outsideApi = !route.startsWith('app/api/');

    if (multipartUnbounded) {
      errors.push(
        `${route}: reads a multipart body without readMultipartWithin — a ceiling is required`
      );
    }
    if (needsBound && (outsideApi || !listed.has(route))) {
      errors.push(
        `${route}: reads a JSON body with no ceiling — read it with readJsonWithin${
          outsideApi ? '' : ', or add it to unbounded.routes (#2101)'
        }`
      );
    }
    if (!needsBound && listed.has(route)) {
      errors.push(
        `${route}: listed under unbounded.routes but its body is ${
          bounded ? 'bounded' : kind
        } — the ratchet records what is still true, so remove it`
      );
    }
  }

  for (const route of listed) {
    if (!(route in rows)) {
      errors.push(`${route}: unbounded.routes names a route the manifest does not carry`);
    }
  }
}

/**
 * The descriptor half (#2470).
 *
 * A migrated route declares its policy once, in the facts object passed to
 * `defineRoute`; `security/api-surface.json` is rendered from that literal
 * rather than verified against heuristics. The gate therefore reads the first
 * argument only, and refuses a descriptor whose facts are not four string
 * literals — a policy hidden behind a variable is a row the file cannot state.
 *
 * A route is *migrated* when every exported HTTP method is a descriptor. A file
 * with one descriptor and one raw export is a half-move the manifest cannot
 * describe, so it fails rather than picking a side.
 */

/** The module that installs every descriptor's guard, ceiling, body and report. */
export const SEAM = 'backend/transport/route.ts';

/** Where the migration's dated exemptions live. */
export const EXEMPTIONS = join(ROOT, 'security', 'api-surface-exemptions.json');

const FACT_KEYS = ['who', 'limiter', 'body', 'telemetry'];
const WHO_ORDER = { public: 0, token: 1, member: 2, admin: 3 };

const DESCRIPTOR_HEAD =
  /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*(?:define\w*Route)\s*(?:<[^>]*>)?\s*\(/g;
const RAW_METHOD =
  /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/g;

/** The index after a balanced `<...>` starting at `open`. */
function skipGenerics(text, open) {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '<') depth += 1;
    else if (text[index] === '>') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return text.length;
}

/** The index of the `}` matching the `{` at `open`, string-aware. */
function balancedBraces(text, open) {
  let depth = 0;
  let quote = null;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** A top-level object literal's `key: value` pairs, in source order. */
function topLevelPairs(objectText) {
  const body = objectText.slice(1, -1);
  const pairs = [];
  let depth = 0;
  let quote = null;
  let start = 0;

  const push = (chunk) => {
    const match = chunk.match(/^\s*([\w$]+)\s*:\s*([\s\S]*?)\s*$/);
    if (match) pairs.push([match[1], match[2]]);
  };

  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' || char === ']' || char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      push(body.slice(start, index));
      start = index + 1;
    }
  }
  push(body.slice(start));
  return pairs;
}

/** A single-quoted or double-quoted string literal, or `null`. */
function stringLiteral(value) {
  const match = value.match(/^(['"])([^'"\\]*)\1$/);
  return match ? match[2] : null;
}

/**
 * Every method a route exports, with the facts it declared, plus the raw
 * exports and any descriptor the parser could not read.
 */
export function descriptorFacts(route, root = ROOT) {
  const text = stripComments(source(route, root));
  const methods = [];
  const errors = [];

  for (const head of text.matchAll(DESCRIPTOR_HEAD)) {
    const method = head[1];
    let index = head.index + head[0].length;
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (text[index] === '<') {
      index = skipGenerics(text, index);
      while (index < text.length && /\s/.test(text[index])) index += 1;
    }
    if (text[index] !== '{') {
      errors.push(`${route}: ${method} descriptor's facts must be one object literal`);
      continue;
    }
    const closing = balancedBraces(text, index);
    if (closing < 0) {
      errors.push(`${route}: ${method} descriptor's facts object is unbalanced`);
      continue;
    }

    const fields = new Map(topLevelPairs(text.slice(index, closing + 1)));
    const facts = {};
    let readable = true;

    for (const key of FACT_KEYS) {
      if (!fields.has(key)) {
        errors.push(`${route}: ${method} descriptor is missing ${key}`);
        readable = false;
        continue;
      }
      const literal = stringLiteral(fields.get(key));
      if (literal === null) {
        errors.push(
          `${route}: ${method} ${key} must be a string literal — the manifest is rendered from this object`
        );
        readable = false;
        continue;
      }
      facts[key] = literal;
    }
    for (const key of fields.keys()) {
      if (!FACT_KEYS.includes(key)) {
        errors.push(`${route}: ${method} descriptor carries an unknown fact '${key}'`);
        readable = false;
      }
    }
    if (!readable) continue;

    if (!WHO.includes(facts.who))
      errors.push(`${route}: ${method} who must be one of ${WHO.join(', ')}`);
    if (!LIMITERS.includes(facts.limiter)) {
      errors.push(`${route}: ${method} limiter must be one of ${LIMITERS.join(', ')}`);
    }
    if (!BODIES.includes(facts.body))
      errors.push(`${route}: ${method} body must be one of ${BODIES.join(', ')}`);
    if (!TELEMETRY.includes(facts.telemetry)) {
      errors.push(`${route}: ${method} telemetry must be one of ${TELEMETRY.join(', ')}`);
    }

    methods.push({ method, ...facts });
  }

  const raw = [...text.matchAll(RAW_METHOD)].map((match) => match[1]);
  return { methods, raw, errors };
}

/** The one row a file's methods render to, in the manifest's own vocabulary. */
export function renderRow(methods) {
  const who = methods.reduce(
    (weakest, method) => (WHO_ORDER[method.who] < WHO_ORDER[weakest] ? method.who : weakest),
    'admin'
  );
  const body = methods.some((method) => method.body === 'multipart')
    ? 'multipart'
    : methods.some((method) => method.body === 'json')
      ? 'json'
      : 'none';
  const limited = methods.find((method) => method.limiter !== 'none');
  const limiter = limited?.limiter ?? 'none';
  const outcome = methods.some((method) => method.telemetry === 'outcome');

  const row = { who };
  if (who !== 'public') row.whoAt = SEAM;
  row.limiter = limiter;
  if (limiter !== 'none') row.limiterAt = SEAM;
  row.body = body;
  row.telemetry = outcome ? 'outcome' : 'none';
  if (outcome) row.telemetryAt = SEAM;
  return row;
}

/** Structural equality, so key order in the manifest does not matter. */
function sameRow(left, right) {
  const canonical = (row) =>
    JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b))));
  return canonical(left) === canonical(right);
}

/** The exemptions file, or `null` when a tree has none (the focused tests). */
export function readExemptions(root = ROOT) {
  const file = root === ROOT ? EXEMPTIONS : join(root, 'security', 'api-surface-exemptions.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function matchesExemption(route, exemptions) {
  if (!exemptions) return false;
  if (exemptions.routes && route in exemptions.routes) return true;
  return (exemptions.groups ?? []).some((group) => route.startsWith(group.prefix));
}

/**
 * The descriptor rules a rendered row cannot see: the file is thin. A migrated
 * route that still reads a body directly, applies its own guard or limiter, or
 * reports its own outcome has moved the policy beside the seam instead of into
 * it, which is the state this change exists to end.
 */
function checkDescriptorSource(route, methods, root, errors) {
  const text = stripComments(source(route, root));

  if (/\b(?:req|request)\.(?:json|text|formData)\s*\(/.test(text)) {
    errors.push(
      `${route}: reads a body directly — a descriptor route must take it from the seam's bounded reader`
    );
  }
  if (
    /\b(?:withAuthenticatedUser|withAuthenticatedStream|withAdminUser|withBearerUser|withSessionOrBearerUser|withTokenCredential)\s*\(/.test(
      text
    )
  ) {
    errors.push(`${route}: applies its own guard — who must be the descriptor's`);
  }
  if (/\bcheckRateLimit\w*\s*\(/.test(text)) {
    errors.push(`${route}: applies its own limiter — limiter must be the descriptor's`);
  }
  if (/\bcaptureMessage\s*\(/.test(text)) {
    errors.push(`${route}: reports its own outcome — telemetry must be the descriptor's`);
  }

  const reports = /\breport\s*\(/.test(text);
  const outcome = methods.some((method) => method.telemetry === 'outcome');
  if (outcome && !reports) {
    errors.push(`${route}: telemetry: outcome with no report(...) call`);
  }
  if (!outcome && reports) {
    errors.push(`${route}: calls report(...) but declares telemetry: none`);
  }
}

/**
 * The whole gate: legacy rows through `validate`, descriptor rows through a
 * fresh render, and every unmigrated route through a dated exemption. The
 * exemption list may only shrink — a migrated route that is still listed fails,
 * which is what forces the entry off the list rather than leaving a stale one.
 */
export function checkSurface({
  manifest,
  raw = '',
  repoRoot = ROOT,
  exemptions = readExemptions(repoRoot),
  today = new Date(),
}) {
  const routes = apiRoutes(repoRoot);
  const migrated = new Map();
  const errors = [];

  for (const route of routes) {
    const facts = descriptorFacts(route, repoRoot);
    errors.push(...facts.errors);
    if (facts.methods.length === 0) continue;
    if (facts.raw.length > 0) {
      errors.push(
        `${route}: mixes a descriptor with a raw ${facts.raw[0]} export — move every method behind defineRoute`
      );
      continue;
    }
    migrated.set(route, facts.methods);
  }

  errors.push(
    ...validate({
      manifest,
      repoRoot,
      routes,
      raw,
      skipRows: new Set(migrated.keys()),
      boundedRoutes: new Set(migrated.keys()),
    })
  );

  for (const [route, methods] of migrated) {
    const expected = renderRow(methods);
    const actual = manifest?.routes?.[route];
    if (!actual) {
      errors.push(
        `${route}: has a descriptor but no row — run npm run check:public-surface -- --write`
      );
    } else if (!sameRow(actual, expected)) {
      errors.push(
        `${route}: the row disagrees with its descriptor — run npm run check:public-surface -- --write`
      );
    }
    if ((manifest?.unbounded?.routes ?? []).includes(route)) {
      errors.push(
        `${route}: its body is bounded by the seam, so it cannot stay on the unbounded ratchet`
      );
    }
    checkDescriptorSource(route, methods, repoRoot, errors);
  }

  for (const route of routes) {
    if (migrated.has(route)) {
      if (exemptions && route in (exemptions.routes ?? {})) {
        errors.push(`${route}: has a descriptor, so remove its exemption`);
      }
      continue;
    }
    if (!matchesExemption(route, exemptions)) {
      errors.push(
        `${route}: still exports a raw method — move it behind defineRoute, or list it in security/api-surface-exemptions.json (#2470)`
      );
    }
  }

  if (exemptions) {
    if (!exemptions.issue) {
      errors.push('security/api-surface-exemptions.json: name the issue the migration belongs to');
    }
    if (!exemptions.expires) {
      errors.push('security/api-surface-exemptions.json: every exemption needs an expiry date');
    } else if (new Date(exemptions.expires) < today) {
      errors.push(
        `security/api-surface-exemptions.json: the exemptions expired on ${exemptions.expires} — migrate or renew`
      );
    }

    const exact = exemptions.routes ?? {};
    for (const route of Object.keys(exact)) {
      if (!routes.includes(route)) {
        errors.push(
          `security/api-surface-exemptions.json: ${route} does not exist — delete the row`
        );
      }
    }
    for (const group of exemptions.groups ?? []) {
      if (!group.prefix || !routes.some((route) => route.startsWith(group.prefix))) {
        errors.push(
          `security/api-surface-exemptions.json: group '${group.prefix ?? ''}' matches no route — delete it`
        );
      }
    }
  }

  return errors;
}

/** Writes every migrated row from its descriptor, and drops bounded entries. */
export function writeManifest({ repoRoot = ROOT, manifestPath = MANIFEST } = {}) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const routes = apiRoutes(repoRoot);
  const next = {};
  const migrated = new Set();

  for (const route of routes) {
    const facts = descriptorFacts(route, repoRoot);
    if (facts.methods.length > 0 && facts.raw.length === 0) {
      next[route] = renderRow(facts.methods);
      migrated.add(route);
      continue;
    }
    if (manifest.routes?.[route]) next[route] = manifest.routes[route];
  }

  const unbounded = (manifest.unbounded?.routes ?? []).filter((route) => !migrated.has(route));
  const rendered = {
    version: manifest.version,
    unbounded: { issue: manifest.unbounded?.issue, routes: unbounded },
    routes: next,
  };
  writeFileSync(manifestPath, `${JSON.stringify(rendered, null, 2)}\n`);
  return { routes: Object.keys(next).length, migrated: migrated.size };
}

export function validate({
  manifest,
  repoRoot = ROOT,
  routes = apiRoutes(repoRoot),
  raw = '',
  skipRows = new Set(),
  boundedRoutes = new Set(),
}) {
  const errors = [];
  const rows = manifest?.routes;
  if (rows === null || typeof rows !== 'object' || Array.isArray(rows)) {
    return ['security/api-surface.json: routes must be an object keyed by route file'];
  }

  for (const route of duplicateRows(raw)) {
    errors.push(
      `${route}: appears more than once — JSON keeps only the last row, so the claim is invisible`
    );
  }

  for (const route of routes) {
    if (!(route in rows)) {
      errors.push(
        `${route}: has no row — decide who may call it, its ceiling, its body and its telemetry in security/api-surface.json`
      );
    }
  }

  for (const route of Object.keys(rows)) {
    if (!routes.includes(route)) {
      errors.push(`${route}: row names a route file that does not exist — delete it`);
    }
  }

  for (const [route, row] of Object.entries(rows)) {
    if (!existsSync(join(repoRoot, route))) continue;
    if (skipRows.has(route)) continue;
    checkRow(route, row, repoRoot, errors);
  }

  checkUnbounded(manifest, rows, repoRoot, errors, boundedRoutes);
  return errors;
}

function summary(rows) {
  const values = Object.values(rows);
  const count = (key, value) => values.filter((row) => row[key] === value).length;
  return {
    routes: values.length,
    public: count('who', 'public'),
    member: count('who', 'member'),
    admin: count('who', 'admin'),
    token: count('who', 'token'),
    unbounded: values.filter((row) => row.limiter === 'none').length,
  };
}

export function main(argv = process.argv.slice(2)) {
  if (!existsSync(MANIFEST)) {
    console.error('✗ security/api-surface.json is missing');
    return 1;
  }

  if (argv.includes('--write')) {
    const written = writeManifest();
    console.log(`  ✓ wrote ${written.routes} rows (${written.migrated} rendered from descriptors)`);
  }

  const raw = readFileSync(MANIFEST, 'utf8');
  const manifest = JSON.parse(raw);
  const errors = checkSurface({ manifest, raw });

  if (errors.length > 0) {
    for (const error of errors) console.error(`✗ ${error}`);
    return 1;
  }

  const counts = summary(manifest.routes ?? {});
  console.log(
    `  ✓ ${counts.routes} routes — ${counts.public} public, ${counts.member} member, ${counts.admin} admin, ${counts.token} token; ${counts.unbounded} with no limiter`
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
