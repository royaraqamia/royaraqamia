import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DISCOVERED_PROBE_ROUTES, PRIVATE_PATHS, PUBLIC_PATHS } from './check-edge-cache.mjs';
import { validateEdgeDocuments, writeEdgeDocumentDocs } from './edge-documents.mjs';
import { EDGE_API_FILE, validateEdgeApi, writeEdgeApiDocs } from './edge-api.mjs';
import { normalizeRoute, resolveBudgetRoutes } from './perf-baseline.mjs';

/**
 * The surface matrix, checked (#561).
 *
 * `perf/surfaces.json` is the program's scope: every user-facing route, who owns
 * its data, what it does with the radio off, and which spec proves it. It lives
 * in the repository rather than an issue body because three other checks have to
 * read it — the precache coverage (#557), the paint budgets (#558) and the
 * screen inventory (#665) — and a list no script can read is a wish.
 *
 * This check answers five questions, all from the working tree, with no build:
 *
 * 1. Does every `app/**\/page.tsx` route belong to exactly one surface? A page
 *    added without a decision fails here.
 * 2. Does every surface marked `shell: precached` have a source that can be
 *    prerendered? A page that reads `searchParams` or cookies can never appear
 *    in `PRECACHE_ROUTES`, which is how `/news` silently lost its shell. This is
 *    a source heuristic and it is deliberately narrow: it sees the page and its
 *    layouts, not a helper they import, so `/hire` — which reads the session
 *    through `getOptionalUser()` — passes here and is caught by the build
 *    instead (`npm run check:precache`). The heuristic is the cheap early
 *    warning; the build is the verdict.
 * 3. Does every claimed spec exist on disk? The first version of this table
 *    named four spec files that do not exist.
 * 4. Does every route carry an edge verdict, does a `public` row describe a
 *    document that can be prerendered, and does `scripts/check-edge-cache.mjs`
 *    probe exactly the paths the matrix calls public or private (#2451)?
 * 5. Does `perf/edge-api.json` declare every public `/api/` GET route that
 *    answers a shared cache — `publicEdgeCache()`, `s-maxage` or
 *    `CDN-Cache-Control` — with a concrete or discovered probe, and do the Rule
 *    4 expression and table in `docs/edge-cache.md` still match it (#2570,
 *    #2693)?
 * 6. Does `docs/specs/surfaces.md` still match the JSON it is generated from?
 *
 * Run with `--write` to regenerate the Markdown after an intentional change.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MATRIX = join(ROOT, 'perf', 'surfaces.json');
const RENDERED = join(ROOT, 'docs', 'specs', 'surfaces.md');
const APP_DIR = join(ROOT, 'app');

export const OWNERS = ['local-store', 'server', 'static', 'device'];
export const READS = ['store', 'snapshot', 'swr', 'needs-connection'];
export const WRITES = ['outbox', 'none'];
export const SHELLS = ['precached', 'swr', 'pinned', 'none'];

/**
 * What the edge does with a route's document (#2451).
 *
 * - `public` — the dashboard's public-document rule must match it, and
 *   `check:edge` must see a `HIT`; a concrete path is probed by
 *   `scripts/check-edge-cache.mjs`.
 * - `private` — the member's document: the edge must not store it, and the
 *   document must not promise a shared cache (`s-maxage`/`public`) either.
 * - `never` — not an edge document: the rule must not match it and the check
 *   does not probe it (a redirect, a per-address screen, a form, an API-adjacent
 *   shell). It is a recorded decision, not an omission.
 */
export const EDGE_VERDICTS = ['public', 'private', 'never'];

/**
 * The build-time markers that make a route render per request. A route that
 * matches one cannot be prerendered, so it cannot be a precached shell — the
 * worker would have no document to fetch.
 *
 * The patterns are deliberately narrow, because the first draft matched prose
 * and client hooks: `cookies()` inside a comment explaining that the subtree no
 * longer calls it, and `useSearchParams()` in a client component, both read as
 * "dynamic" and produced four false failures. Markers match comment-stripped
 * source, and the `searchParams` form is only the awaited server prop.
 */
const DYNAMIC_MARKERS = [
  { pattern: /\bawait\s+(?:props\.)?searchParams\b/, name: 'await searchParams' },
  { pattern: /\bcookies\s*\(\s*\)/, name: 'cookies()' },
  { pattern: /\bheaders\s*\(\s*\)/, name: 'headers()' },
  { pattern: /\bconnection\s*\(\s*\)/, name: 'connection()' },
  { pattern: /\bunstable_noStore\s*\(/, name: 'unstable_noStore()' },
  { pattern: /dynamic\s*=\s*['"]force-dynamic['"]/, name: "dynamic = 'force-dynamic'" },
];

/** Every page route the app defines, as `/segment/[param]` strings. */
export function pageRoutes(appDir = APP_DIR) {
  const routes = [];

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === 'page.tsx' || entry.name === 'page.jsx') {
        routes.push(toRoute(relative(appDir, dir)));
      }
    }
  };

  walk(appDir);
  return routes.sort();
}

/** `account/(app)/plan` → `/account/plan`; route groups are not segments. */
export function toRoute(relativeDir) {
  // Split on either separator: `pageRoutes` feeds a `path.relative` result,
  // which is backslash-separated on Windows and slash-separated elsewhere.
  const segments = relativeDir
    .split(/[\\/]/)
    .filter((segment) => segment.length > 0 && !/^\(.*\)$/.test(segment));
  return `/${segments.join('/')}`;
}

/**
 * The surface that owns a route. An exact `routes` entry wins; otherwise the
 * longest matching `prefix` does. Two surfaces claiming the same route is an
 * error rather than a silent first-wins, so the table cannot drift into overlap.
 */
export function matchSurfaces(route, surfaces) {
  const exact = surfaces.filter((surface) => (surface.routes ?? []).includes(route));
  if (exact.length > 0) return exact;

  const prefixed = surfaces.filter(
    (surface) =>
      typeof surface.prefix === 'string' &&
      (route === surface.prefix || route.startsWith(`${surface.prefix}/`))
  );
  if (prefixed.length === 0) return [];

  const longest = Math.max(...prefixed.map((surface) => surface.prefix.length));
  return prefixed.filter((surface) => surface.prefix.length === longest);
}

/**
 * A surface's verdict for one route. A string covers every route the surface
 * lists (and a prefix-only surface); a map exists because one surface can ship
 * two documents with opposite postures — `/chats` is public and `/chats/[id]`
 * is not (#2451).
 */
export function edgeVerdictFor(surface, route) {
  if (typeof surface.edge === 'string') return surface.edge;
  if (!surface.edge || typeof surface.edge !== 'object') return undefined;
  return route === undefined ? undefined : surface.edge[route];
}

/** Whether a pathname is a concrete instance of a `[param]` route pattern. */
export function matchesRoutePattern(pathname, pattern) {
  const route = (pattern.split('?')[0] || '/').split('/');
  const path = pathname.split('/');
  if (route.length !== path.length) return false;
  return route.every((segment, index) =>
    /^\[[^\]]+\]$/.test(segment) ? path[index].length > 0 : segment === path[index]
  );
}

/** The verdict that governs a probed path: exact route, then pattern, then prefix. */
export function edgeVerdictAt(path, surfaces) {
  const pathname = path.split('?')[0] || '/';

  for (const surface of surfaces) {
    for (const route of surface.routes ?? []) {
      if (route.split('?')[0] === pathname) {
        const verdict = edgeVerdictFor(surface, route);
        if (verdict !== undefined) return verdict;
      }
    }
  }

  for (const surface of surfaces) {
    for (const route of surface.routes ?? []) {
      if (/\[[^\]]+\]/.test(route) && matchesRoutePattern(pathname, route)) {
        return edgeVerdictFor(surface, route);
      }
    }
  }

  const prefixed = surfaces.filter(
    (surface) =>
      typeof surface.prefix === 'string' &&
      (pathname === surface.prefix || pathname.startsWith(`${surface.prefix}/`))
  );
  if (prefixed.length === 0) return undefined;
  const longest = Math.max(...prefixed.map((surface) => surface.prefix.length));
  return edgeVerdictFor(prefixed.find((surface) => surface.prefix.length === longest));
}

/** The page and layout sources a route renders through. */
export function routeSources(route, appDir = APP_DIR) {
  const segments = route.split('/').filter(Boolean);
  const files = [];
  let dir = appDir;

  const pageFile = ['page.tsx', 'page.jsx'].map((name) => join(dir, ...segments, name));
  for (const candidate of pageFile) {
    if (existsSync(candidate)) {
      files.push(candidate);
      dir = join(dir, ...segments);
      break;
    }
  }

  // Layouts above the page decide its rendering mode too: a layout that reads
  // cookies makes every route beneath it dynamic.
  const chain = [appDir];
  let cursor = appDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    if (existsSync(cursor)) chain.push(cursor);
  }
  for (const dirPath of chain) {
    for (const name of ['layout.tsx', 'layout.jsx']) {
      const candidate = join(dirPath, name);
      if (existsSync(candidate) && !files.includes(candidate)) files.push(candidate);
    }
  }

  return files;
}

/** Drops block and line comments, keeping URLs inside strings intact. */
export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

const FORCE_STATIC_MARKER = /\bdynamic\s*=\s*['"]force-static['"]/;
const REDIRECT_CALL = /\b(?:permanentRedirect|redirect)\s*\(/;
const REQUEST_READ_MARKER =
  /\b(?:getOptionalUser|getAuthUser|requireAuth|geoCountry|useSearchParams)\s*\(|\bsearchParams\b/;
const FORM_MARKER = /<form\b|\b[A-Z]\w*(?:Form|Flow)\b/;
const WEIGHT_SAMPLE_MARKER = /weight-sample:\s*(\S+)/;

/**
 * Whether a `never` verdict is justified by the route's source (#2666).
 *
 * `never` is for documents the edge must not mint: a redirect, an address- or
 * request-shaped screen, or a form. A route whose source declares
 * `dynamic = 'force-static'` is the opposite — a crawlable static 200 document
 * — and was the exact way `/quran`, `/athkar` and `/scan` sat uncached while
 * the matrix called them redirects. An exception needs an explicit reason and
 * a source token that proves the row still describes the same screen.
 */
export function neverVerdict(route, surface, repoRoot = ROOT) {
  const pathname = route.split('?')[0] || '/';
  const sources = routeSources(pathname, join(repoRoot, 'app'));
  const sourceTexts = sources
    .filter((file) => existsSync(file))
    .map((file) => {
      const raw = readFileSync(file, 'utf8');
      return { file, source: stripComments(raw), raw };
    });

  for (const { file, source } of sourceTexts) {
    if (FORCE_STATIC_MARKER.test(source)) {
      return {
        ok: false,
        reason: `${relative(repoRoot, file)} declares dynamic = 'force-static' — a static 200 document belongs on the public side with a probe and a rule, not edge: never`,
      };
    }
  }

  const explicit = surface.edgeNever?.[route];
  if (explicit !== undefined) {
    if (
      !explicit ||
      typeof explicit !== 'object' ||
      typeof explicit.reason !== 'string' ||
      explicit.reason.trim().length === 0 ||
      typeof explicit.evidence !== 'string' ||
      explicit.evidence.trim().length === 0
    ) {
      return {
        ok: false,
        reason: 'edgeNever needs a non-empty reason and a source evidence token',
      };
    }
    if (!sourceTexts.some(({ source }) => source.includes(explicit.evidence))) {
      return {
        ok: false,
        reason: `edgeNever evidence "${explicit.evidence}" does not appear in the route source`,
      };
    }
    return { ok: true, reason: 'explicit reason' };
  }

  if (/\[[^\]]+\]/.test(pathname)) return { ok: true, reason: 'dynamic route segment' };
  if (dynamicMarker(sources)) return { ok: true, reason: 'renders per request' };

  const pageSource = sourceTexts.map(({ source }) => source).join('\n');
  if (REDIRECT_CALL.test(pageSource)) return { ok: true, reason: 'redirects' };
  if (REQUEST_READ_MARKER.test(pageSource)) return { ok: true, reason: 'reads request state' };
  if (FORM_MARKER.test(pageSource)) return { ok: true, reason: 'form screen' };
  const rawPageSource = sourceTexts.map(({ raw }) => raw).join('\n');
  const sample = rawPageSource.match(WEIGHT_SAMPLE_MARKER)?.[1];
  if (sample && /\[[^\]]+\]/.test(sample)) {
    return { ok: true, reason: `weight sample of ${sample}` };
  }

  return {
    ok: false,
    reason:
      'is not a redirect, a per-address/request screen or a form in its source — make it public with a probe and a rule, or record an edgeNever { reason, evidence } in perf/surfaces.json',
  };
}

/** Whether the source can be prerendered; returns the marker that stops it. */
export function dynamicMarker(sources) {
  for (const file of sources) {
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, 'utf8');
    // A client component cannot call the server request APIs, so a match there
    // would be a local name rather than a rendering decision.
    if (/^['"]use client['"]/.test(raw.trimStart())) continue;
    const source = stripComments(raw);
    for (const marker of DYNAMIC_MARKERS) {
      if (marker.pattern.test(source)) {
        return { file: relative(ROOT, file), marker: marker.name };
      }
    }
  }
  return null;
}

/**
 * The concrete paths `perf/budget.json`'s `routes` keys hold, expanded through
 * the same `weightSamples` the live gate uses, or `null` when there is no file.
 */
export function routeBudgetCoverage(matrix, repoRoot = ROOT) {
  const path = join(repoRoot, 'perf', 'budget.json');
  if (!existsSync(path)) return null;
  try {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    return resolveBudgetRoutes(file?.routes ?? {}, matrix.weightSamples ?? {});
  } catch {
    // A malformed budget is its own failure; an empty map makes every sample
    // report the missing row rather than hiding it.
    return {};
  }
}

/**
 * Every pattern in the matrix and every concrete `weightSamples` path must
 * resolve to a `routes` row (#2521). `default` is a fallback for a metric a
 * route does not constrain, not a ceiling for a document class: a pattern that
 * only reaches `default` gets priced against numbers written for other routes.
 */
function checkBudgetCoverage(matrix, routeBudget, errors) {
  if (!routeBudget) return;
  const unresolved = [];

  for (const [pattern, value] of Object.entries(matrix.weightSamples ?? {})) {
    const missing = samplePaths(value)
      .map(normalizeRoute)
      .filter((sample) => !routeBudget[sample]);
    if (missing.length > 0) {
      unresolved.push(`${pattern} (${missing.join(', ')})`);
    }
  }

  if (unresolved.length > 0) {
    errors.push(
      `perf/budget.json has no routes row for ${unresolved.join('; ')} — a matrix pattern and every weightSamples path must resolve to its own ceiling, because default is a fallback for an unconstrained metric, not a ceiling for a document class (#2521)`
    );
  }
}

/** The surface ids `perf/paint-budget.json` gates, or `null` when there is no file. */
export function paintBudgetIds(path) {
  if (!existsSync(path)) return null;
  try {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    return new Set((file.surfaces ?? []).map((surface) => surface.id));
  } catch {
    // A malformed budget is its own failure; an empty set makes the row that
    // names it report the problem rather than hide it.
    return new Set();
  }
}

function checkEnums(surface, errors) {
  const where = `surface "${surface.id}"`;
  if (!surface.id) errors.push('a surface has no id');
  if (!OWNERS.includes(surface.owner)) errors.push(`${where}: owner must be one of ${OWNERS}`);
  if (!READS.includes(surface.read)) errors.push(`${where}: read must be one of ${READS}`);
  if (!WRITES.includes(surface.write)) errors.push(`${where}: write must be one of ${WRITES}`);
  if (!SHELLS.includes(surface.shell)) errors.push(`${where}: shell must be one of ${SHELLS}`);
  if (!Array.isArray(surface.routes) && typeof surface.prefix !== 'string') {
    errors.push(`${where}: needs routes[] or prefix`);
  }
}

/** A weight sample is a concrete path or a non-empty list of concrete paths. */
function hasWeightSample(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((sample) => typeof sample === 'string' && sample.trim().length > 0)
  );
}

function samplePaths(value) {
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.filter((sample) => typeof sample === 'string') : [];
}

/**
 * A sample page that says which pattern it stands for (#1875).
 *
 * A static page at the sample path wins over the dynamic segment in Next's
 * route table, so it can stand in for a different document: `/chats/new` was
 * priced as `/chats/[id]`. A deliberate sample page (#2356) is allowed, but it
 * has to declare the pattern in its source so the claim is reviewable.
 */
const SAMPLE_MARKER = /weight-sample:\s*(\S+)/;

/**
 * The mechanical half of #1875: a `weightSamples` path that is also a static
 * `page.tsx` must either not exist (the pattern renders it) or declare
 * `weight-sample: <pattern>` (a sample page the pattern owns).
 */
function checkSamplePages(matrix, repoRoot, errors) {
  const appDir = join(repoRoot, 'app');
  for (const [pattern, value] of Object.entries(matrix.weightSamples ?? {})) {
    if (!/\[[^\]]+\]/.test(pattern)) continue;
    for (const sample of samplePaths(value)) {
      const file = join(appDir, sample.replace(/^\//, ''), 'page.tsx');
      if (!existsSync(file)) continue;
      const declared = readFileSync(file, 'utf8').match(SAMPLE_MARKER)?.[1];
      if (declared === pattern) continue;
      errors.push(
        `weightSamples ${pattern} -> ${sample}: a static page at ${relative(repoRoot, file)} wins over the segment and draws a different document — sample a path the pattern renders, or mark that page "weight-sample: ${pattern}" if it is the pattern's own sample (#1875)`
      );
    }
  }
}

/**
 * Every route must have an edge verdict (#2451). The dashboard rule, the
 * document and `check:edge`'s probe list were three hand-kept copies that had
 * drifted in both directions: `/chats` was in none of them, and five product
 * roots the dashboard caches were in none of them either. The matrix row is now
 * the declaration, and this is what makes a route arrive without one fail.
 */
function checkEdgeVerdicts(surface, errors) {
  const where = `surface "${surface.id}"`;
  const routes = surface.routes ?? [];
  const edge = surface.edge;
  const valid = (value) => EDGE_VERDICTS.includes(value);

  if (edge === undefined) {
    errors.push(
      `${where}: no edge verdict — add \`edge\` to perf/surfaces.json (${EDGE_VERDICTS.join(' | ')}) so check:edge can prove what the cloud does with the document (#2451)`
    );
    return;
  }

  if (typeof edge === 'string') {
    if (!valid(edge)) {
      errors.push(`${where}: edge "${edge}" must be one of ${EDGE_VERDICTS.join(', ')}`);
    }
    return;
  }

  if (edge === null || typeof edge !== 'object' || Array.isArray(edge)) {
    errors.push(`${where}: edge must be a verdict or a route → verdict map`);
    return;
  }

  if (routes.length === 0) {
    errors.push(`${where}: a prefix-only surface needs one edge verdict, not a map`);
    return;
  }

  for (const [route, verdict] of Object.entries(edge)) {
    if (!routes.includes(route)) {
      errors.push(`${where}: edge names ${route}, which the surface does not list`);
    }
    if (!valid(verdict)) {
      errors.push(
        `${where}: edge ${route} "${verdict}" must be one of ${EDGE_VERDICTS.join(', ')}`
      );
    }
  }

  for (const route of routes) {
    if (!(route in edge)) {
      errors.push(
        `${where}: ${route} has no edge verdict — a surface whose documents disagree names each one`
      );
    }
  }
}

/**
 * A `never` verdict has to be earned by the route's source (#2666): a
 * force-static 200 document may not sit on the uncached side of the matrix,
 * and every other never row must be a redirect, a per-address/request screen,
 * a form, or carry an explicit reason whose evidence token is in the source.
 */
function checkNeverVerdicts(surface, repoRoot, errors) {
  const neverRoutes = (surface.routes ?? []).filter(
    (route) => edgeVerdictFor(surface, route) === 'never'
  );
  const reasons = surface.edgeNever;
  if (reasons !== undefined) {
    if (!reasons || typeof reasons !== 'object' || Array.isArray(reasons)) {
      errors.push(`surface "${surface.id}": edgeNever must be a route → { reason, evidence } map`);
    } else {
      for (const route of Object.keys(reasons)) {
        if (!neverRoutes.includes(route)) {
          errors.push(
            `surface "${surface.id}": edgeNever names ${route}, which is not marked edge: never`
          );
        }
      }
    }
  }
  for (const route of neverRoutes) {
    const verdict = neverVerdict(route, surface, repoRoot);
    if (!verdict.ok) {
      errors.push(`surface "${surface.id}" marks ${route} edge: never, but ${verdict.reason}`);
    }
  }
}

/**
 * The probe list and the matrix have to be the same decision (#2451): a public
 * row without a probe leaves the dashboard free to forget the rule, and a probe
 * whose row is not public says the check is measuring something the matrix
 * never decided.
 */
function checkEdgeProbes(matrix, probes, errors) {
  const surfaces = matrix.surfaces ?? [];
  const publicProbes = new Set(probes.public.map((path) => path.split('?')[0]));

  for (const path of probes.public) {
    if (path.startsWith('/api/')) continue;
    const verdict = edgeVerdictAt(path, surfaces);
    if (verdict !== 'public') {
      errors.push(
        `PUBLIC_PATHS probes ${path}, but ${
          verdict ? `its surface says edge: ${verdict}` : 'no surface row claims it'
        } — the probe and perf/surfaces.json disagree`
      );
    }
  }

  for (const path of probes.private) {
    if (path.startsWith('/api/')) continue;
    const verdict = edgeVerdictAt(path, surfaces);
    if (verdict !== 'private') {
      errors.push(
        `PRIVATE_PATHS probes ${path}, but ${
          verdict ? `its surface says edge: ${verdict}` : 'no surface row claims it'
        } — the probe and perf/surfaces.json disagree`
      );
    }
  }

  for (const surface of surfaces) {
    for (const route of surface.routes ?? []) {
      if (/\[[^\]]+\]/.test(route)) continue;
      if (edgeVerdictFor(surface, route) !== 'public') continue;
      if (!publicProbes.has(route.split('?')[0])) {
        errors.push(
          `surface "${surface.id}" calls ${route} a public document, but PUBLIC_PATHS in scripts/check-edge-cache.mjs never probes it`
        );
      }
    }
  }
}

export function validate({
  matrix,
  repoRoot = ROOT,
  routes = pageRoutes(),
  probes = null,
  checkEdgeApiDocs = true,
}) {
  const errors = [];
  const surfaces = matrix.surfaces ?? [];
  const defaultUngated = matrix.defaultUngated;
  const paintIds = paintBudgetIds(join(repoRoot, 'perf', 'paint-budget.json'));

  const seenIds = new Set();
  for (const surface of surfaces) {
    if (seenIds.has(surface.id)) errors.push(`duplicate surface id "${surface.id}"`);
    seenIds.add(surface.id);
    checkEnums(surface, errors);
    checkEdgeVerdicts(surface, errors);
    checkNeverVerdicts(surface, repoRoot, errors);

    for (const spec of surface.specs ?? []) {
      if (!existsSync(join(repoRoot, spec))) {
        errors.push(`surface "${surface.id}" names a spec that does not exist: ${spec}`);
      }
    }

    if (!surface.paint && !surface.ungated && !defaultUngated) {
      errors.push(
        `surface "${surface.id}" has no paint budget and no ungated reason — #558 needs one or the other`
      );
    }

    // A row that claims a paint budget has to name one the gate actually runs, or
    // the matrix says "gated" while nothing measures it (#558).
    if (surface.paint && paintIds !== null && !paintIds.has(surface.paint)) {
      errors.push(
        `surface "${surface.id}" names paint budget "${surface.paint}", which perf/paint-budget.json does not define`
      );
    }

    for (const route of surface.routes ?? []) {
      if (/\[[^\]]+\]/.test(route) && !hasWeightSample((matrix.weightSamples ?? {})[route])) {
        errors.push(
          `surface "${surface.id}": ${route} has no weightSamples entry — the live weight gate cannot price it (#1662)`
        );
      }
    }

    for (const route of surface.routes ?? []) {
      if (surface.shell !== 'precached') continue;
      const source = dynamicMarker(routeSources(route, join(repoRoot, 'app')));
      if (source) {
        errors.push(
          `surface "${surface.id}" claims shell: precached for ${route}, but ${source.file} reads ${source.marker} — that route can never be prerendered, so it can never be precached`
        );
      }
    }

    // A document the edge stores must be the same bytes for a guest and a
    // member. A route that reads cookies, headers or search params is rendered
    // per request, so a `public` verdict on it would cache one viewer's answer
    // for everyone (#2451).
    for (const route of surface.routes ?? []) {
      if (edgeVerdictFor(surface, route) !== 'public') continue;
      const pathname = route.split('?')[0] || '/';
      const source = dynamicMarker(routeSources(pathname, join(repoRoot, 'app')));
      if (source) {
        errors.push(
          `surface "${surface.id}" marks ${route} edge: public, but ${source.file} reads ${source.marker} — a cached document cannot render per viewer`
        );
      }
    }
  }

  const uncovered = [];
  const ambiguous = [];
  for (const route of routes) {
    const matches = matchSurfaces(route, surfaces);
    if (matches.length === 0) uncovered.push(route);
    else if (matches.length > 1) {
      ambiguous.push(`${route} → ${matches.map((surface) => surface.id).join(', ')}`);
    }
  }

  if (uncovered.length > 0) {
    errors.push(
      `routes with no surface (decide their offline behaviour in perf/surfaces.json): ${uncovered.join(', ')}`
    );
  }
  if (ambiguous.length > 0) {
    errors.push(`routes claimed by more than one surface: ${ambiguous.join('; ')}`);
  }

  checkSamplePages(matrix, repoRoot, errors);
  checkBudgetCoverage(matrix, routeBudgetCoverage(matrix, repoRoot), errors);
  if (probes) checkEdgeProbes(matrix, probes, errors);

  const edgeDocsPath = join(repoRoot, 'docs', 'edge-cache.md');
  if (existsSync(edgeDocsPath)) {
    try {
      const docs = readFileSync(edgeDocsPath, 'utf8');
      errors.push(
        ...validateEdgeDocuments({
          matrix,
          docs: checkEdgeApiDocs ? docs : null,
        })
      );
    } catch (error) {
      errors.push(`docs/edge-cache.md: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const edgeApiPath = join(repoRoot, 'perf', 'edge-api.json');
  if (existsSync(edgeApiPath)) {
    try {
      const manifest = JSON.parse(readFileSync(edgeApiPath, 'utf8'));
      const docsPath = join(repoRoot, 'docs', 'edge-cache.md');
      const docs = existsSync(docsPath) ? readFileSync(docsPath, 'utf8') : '';
      errors.push(
        ...validateEdgeApi({
          manifest,
          repoRoot,
          probes,
          docs: checkEdgeApiDocs ? docs : null,
        })
      );
    } catch (error) {
      errors.push(`${EDGE_API_FILE}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return errors;
}

function cells(surface) {
  const routes = [
    ...(surface.routes ?? []),
    ...(typeof surface.prefix === 'string' ? [`${surface.prefix}/**`] : []),
  ];
  return [
    `\`${surface.id}\``,
    routes.map((route) => `\`${route}\``).join('<br>'),
    surface.owner,
    surface.read,
    surface.write,
    surface.shell,
    edgeCell(surface),
    (surface.specs ?? []).length > 0
      ? surface.specs.map((spec) => `\`${spec.split('/').pop()}\``).join('<br>')
      : '_ungated_',
    surface.paint ? `\`paint:${surface.paint}\`` : '',
    surface.issue ?? '',
  ];
}

/** One verdict, or the routes grouped by verdict when a surface ships both. */
function edgeCell(surface) {
  if (typeof surface.edge === 'string') return surface.edge;
  if (!surface.edge) return '';
  const grouped = new Map();
  for (const [route, verdict] of Object.entries(surface.edge)) {
    grouped.set(verdict, [...(grouped.get(verdict) ?? []), route]);
  }
  return [...grouped]
    .map(([verdict, routes]) => `${verdict} (${routes.map((route) => `\`${route}\``).join(', ')})`)
    .join('<br>');
}

export function renderMarkdown(matrix) {
  const header =
    '<!-- Generated by scripts/check-surfaces.mjs from perf/surfaces.json — do not edit by hand.\n' +
    '     Run `npm run check:surfaces -- --write` after changing the JSON. -->\n\n';
  const intro =
    '# Surface matrix\n\n' +
    'Every user-facing route, what owns its data, and what it owes the user with the radio off. ' +
    'This is the scope of the offline program (#486): a route added without a row fails ' +
    '`npm run check:surfaces`, and so does a `precached` claim on a page that cannot be prerendered.\n\n' +
    '`shell` describes the remote document. The app has no bundle, so there is no `bundle` column: a ' +
    'surface the app does not draw natively is the document. `Edge` is what the edge does with that ' +
    'document (`public`, `private` or `never`, decided per route when one surface ships both) — a row ' +
    'without a verdict fails `npm run check:surfaces`, and a public row must be probed by ' +
    '`npm run check:edge` (#2451). `Paint` names the ' +
    'row in `perf/paint-budget.json` that the paint gate measures (#558); an empty cell is a row the ' +
    'gate cannot see yet.\n\n';

  const rows = (matrix.surfaces ?? [])
    .map((surface) => `| ${cells(surface).join(' | ')} |`)
    .join('\n');
  const table =
    '| Surface | Routes | Owner | Offline read | Offline write | Shell | Edge | Verified by | Paint | Issue |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
    `${rows}\n\n`;

  const ungated = matrix.defaultUngated ? `_ungated_ — ${matrix.defaultUngated}\n` : '';
  return `${header}${intro}${table}${ungated}`;
}

export function main(argv = process.argv.slice(2)) {
  if (!existsSync(MATRIX)) {
    console.error('✗ perf/surfaces.json is missing');
    return 1;
  }

  const matrix = JSON.parse(readFileSync(MATRIX, 'utf8'));
  const write = argv.includes('--write');
  const errors = validate({
    matrix,
    probes: {
      public: PUBLIC_PATHS,
      private: PRIVATE_PATHS,
      discovered: DISCOVERED_PROBE_ROUTES,
    },
    checkEdgeApiDocs: !write,
  });
  const rendered = renderMarkdown(matrix);

  if (write && errors.length === 0) {
    writeFileSync(RENDERED, rendered);
    console.log(`  ✓ ${relative(ROOT, RENDERED)} regenerated`);
    if (writeEdgeDocumentDocs(ROOT, matrix)) {
      console.log('  ✓ docs/edge-cache.md Rule 1 expression and table regenerated');
    }
    const edgeApiPath = join(ROOT, EDGE_API_FILE);
    if (existsSync(edgeApiPath)) {
      const manifest = JSON.parse(readFileSync(edgeApiPath, 'utf8'));
      if (writeEdgeApiDocs(ROOT, manifest)) {
        console.log('  ✓ docs/edge-cache.md edge API expression and table regenerated');
      }
    }
  } else if (!write) {
    const current = existsSync(RENDERED) ? readFileSync(RENDERED, 'utf8') : '';
    if (current !== rendered) {
      errors.push(
        `${relative(ROOT, RENDERED)} does not match perf/surfaces.json — run \`npm run check:surfaces -- --write\``
      );
    }
  }

  if (errors.length > 0) {
    for (const error of errors) console.error(`✗ ${error}`);
    return 1;
  }

  const count = (matrix.surfaces ?? []).length;
  const ungated = (matrix.surfaces ?? []).filter(
    (surface) => !surface.paint && surface.specs?.length === 0
  ).length;
  console.log(`  ✓ ${count} surfaces, ${ungated} with no behaviour spec`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
