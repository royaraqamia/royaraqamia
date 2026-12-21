import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The public API reads the edge may cache (#2570).
 *
 * A route that opts into `publicEdgeCache(seconds)` used to be a decision
 * written in code, a second hand-kept regex in `docs/edge-cache.md`, and a
 * third hand-kept probe list in `scripts/check-edge-cache.mjs`. Nothing compared
 * the three, so `/api/community/[slug]` shipped with `s-maxage=300` and no edge
 * match, and `/api/plans/catalog` did the same.
 *
 * `perf/edge-api.json` is the one declaration: its rows generate the Rule 4
 * expression and table, and its samples (or `sampleFrom` discovery rules) are
 * the `check:edge` probes. This module validates that the manifest, the routes
 * and the document agree, and scans every GET route under `app/**\/route.ts`
 * for a public shared-cache answer — `publicEdgeCache()`, `s-maxage`, or
 * `CDN-Cache-Control` — that has no manifest row. The dashboard application
 * stays a manual step; the document's expression is no longer typed separately
 * from the probes.
 */

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EDGE_API_FILE = 'perf/edge-api.json';
export const EDGE_API_DOC = 'docs/edge-cache.md';

export const EXPRESSION_START = '<!-- edge-api:expression:start -->';
export const EXPRESSION_END = '<!-- edge-api:expression:end -->';
export const TABLE_START = '<!-- edge-api:table:start -->';
export const TABLE_END = '<!-- edge-api:table:end -->';

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The rows whose concrete sample `check:edge` probes. */
export function edgeApiProbePaths(manifest) {
  return (manifest?.reads ?? [])
    .filter(
      (read) => read?.probe !== false && typeof read?.sample === 'string' && read.sample.length > 0
    )
    .map((read) => read.sample);
}

/** The rows whose concrete sample `check:edge` discovers from a public page. */
export function edgeApiDiscoveryRows(manifest) {
  return (manifest?.reads ?? [])
    .filter(
      (read) =>
        read?.probe !== false &&
        typeof read?.sampleFrom === 'string' &&
        read.sampleFrom.length > 0 &&
        typeof read?.route === 'string' &&
        (typeof read?.sample !== 'string' || read.sample.length === 0)
    )
    .map((read) => ({ route: read.route, from: read.sampleFrom }));
}

const DYNAMIC_SEGMENT = /^\[[^\]]+\]$/;

/** A dynamic route supported by the renderer: one trailing `[param]` segment. */
function dynamicRouteShape(route) {
  const segments = route.split('/');
  const last = segments[segments.length - 1] ?? '';
  if (!DYNAMIC_SEGMENT.test(last)) return null;
  if (segments.slice(0, -1).some((segment) => /\[[^\]]+\]/.test(segment))) return null;
  return { prefix: route.slice(0, route.length - last.length) };
}

/**
 * The non-public static siblings a trailing dynamic route needs excluded.
 *
 * Cloudflare's `matches` operator needs a Business plan, so the Free-plan
 * single-segment match is `starts_with` + `not ends_with "/"` + a `substring`
 * with no slash, plus an explicit `not in` set for the static siblings the
 * prefix would otherwise catch.
 */
function staticSiblingRoutes(route, repoRoot, manifest) {
  const shape = dynamicRouteShape(route);
  if (!shape) return [];
  const parent = route.slice(0, route.lastIndexOf('/'));
  const parentDir = join(repoRoot, 'app', ...parent.slice(1).split('/').filter(Boolean));
  if (!existsSync(parentDir)) return [];
  const publicRoutes = new Set((manifest?.reads ?? []).map((read) => read?.route));
  return readdirSync(parentDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('[') &&
        !entry.name.startsWith('_') &&
        !entry.name.startsWith('.') &&
        !/^\(.*\)$/.test(entry.name) &&
        !publicRoutes.has(`${parent}/${entry.name}`)
    )
    .map((entry) => `${parent}/${entry.name}`)
    .sort();
}

/** The Cloudflare Rule 4 expression rendered from the manifest. */
export function edgeApiExpression(manifest) {
  const clauses = (manifest?.reads ?? []).map((read) => {
    const route = String(read?.route ?? '');
    if (!/\[[^\]]+\]/.test(route)) return `http.request.uri.path eq ${JSON.stringify(route)}`;
    const shape = dynamicRouteShape(route);
    if (!shape) return `http.request.uri.path eq ${JSON.stringify(route)}`;
    const parts = [
      `starts_with(http.request.uri.path, ${JSON.stringify(shape.prefix)})`,
      'not ends_with(http.request.uri.path, "/")',
      `not (substring(http.request.uri.path, ${shape.prefix.length}) contains "/")`,
    ];
    if (Array.isArray(read.exclude) && read.exclude.length > 0) {
      const excluded = read.exclude.map((path) => JSON.stringify(path)).join(' ');
      parts.push(`not http.request.uri.path in {${excluded}}`);
    }
    return `(${parts.join(' and ')})`;
  });
  return `(http.request.method eq "GET" and (${clauses.join(' or ')}))`;
}

/** The Markdown table rendered from the manifest, padded the way Prettier aligns it. */
export function edgeApiTable(manifest) {
  const rows = (manifest?.reads ?? []).map((read) => [
    `\`${read.route}\``,
    String(read.who ?? ''),
    String(read.sMaxAge ?? ''),
    Array.isArray(read.vary) ? read.vary.join(', ') : String(read.vary ?? ''),
  ]);
  const table = [['Path', 'Who reads it', '`s-maxage`', 'Vary'], ...rows];
  const widths = table[0].map((_, index) => Math.max(...table.map((row) => row[index].length)));
  const line = (cells) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  const separator = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
  return [line(table[0]), separator, ...rows.map(line)].join('\n');
}

function expressionBlock(manifest) {
  return `\`\`\`text\n${edgeApiExpression(manifest)}\n\`\`\``;
}

function replaceBlock(text, start, end, body) {
  const pattern = new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}`);
  if (!pattern.test(text)) throw new Error(`missing ${start} … ${end} markers`);
  return text.replace(pattern, () => `${start}\n\n${body}\n\n${end}`);
}

/** Rewrite the two generated blocks in `docs/edge-cache.md` from the manifest. */
export function applyEdgeApiDocs(docText, manifest) {
  let next = replaceBlock(docText, EXPRESSION_START, EXPRESSION_END, expressionBlock(manifest));
  next = replaceBlock(next, TABLE_START, TABLE_END, edgeApiTable(manifest));
  return next;
}

export function writeEdgeApiDocs(repoRoot, manifest) {
  const path = join(repoRoot, EDGE_API_DOC);
  const current = readFileSync(path, 'utf8');
  const next = applyEdgeApiDocs(current, manifest);
  if (next === current) return false;
  writeFileSync(path, next);
  return true;
}

/** A pathname is a concrete instance of a `[param]` route pattern. */
export function matchesEdgeRoute(pattern, pathname) {
  const route = (pattern.split('?')[0] || '/').split('/');
  const path = (pathname.split('?')[0] || '/').split('/');
  if (route.length !== path.length) return false;
  return route.every((segment, index) =>
    /^\[[^\]]+\]$/.test(segment) ? path[index].length > 0 : segment === path[index]
  );
}

function routePatternOf(file, appDir) {
  const rel = relative(appDir, dirname(file))
    .split(sep)
    .filter((segment) => segment.length > 0 && !/^\(.*\)$/.test(segment));
  return `/${rel.join('/')}`;
}

function routeFiles(repoRoot) {
  const appDir = join(repoRoot, 'app');
  if (!existsSync(appDir)) return [];
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === 'route.ts') files.push(full);
    }
  };
  walk(appDir);
  return files.sort();
}

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

const DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=)/gm;

/** Top-level declarations in one module, as `name → source block`. */
function declarationsOf(file) {
  const source = readFileSync(file, 'utf8');
  const matches = [...source.matchAll(DECLARATION)];
  const blocks = new Map();
  matches.forEach((match, index) => {
    const name = match[1] ?? match[2];
    if (!name) return;
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length;
    blocks.set(name, source.slice(match.index, end));
  });
  return blocks;
}

function resolveModule(spec, fromFile, repoRoot) {
  let base;
  if (spec.startsWith('@/')) base = join(repoRoot, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null;

  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const IMPORT = /import\s+(?:type\s+)?(?:\{([^}]*)\}|([A-Za-z_$][\w$]*))\s+from\s+['"]([^'"]+)['"]/g;

function importsOf(file, repoRoot) {
  const source = readFileSync(file, 'utf8');
  const out = new Map();
  for (const match of source.matchAll(IMPORT)) {
    const target = resolveModule(match[3], file, repoRoot);
    if (!target) continue;

    const entries = match[1]
      ? match[1]
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [match[2]];
    for (const entry of entries) {
      const withoutType = entry.replace(/^type\s+/, '');
      const [imported, local] = withoutType.split(/\s+as\s+/).map((part) => part.trim());
      if (!imported) continue;
      out.set(local || imported, { file: target, imported });
    }
  }
  return out;
}

/**
 * Whether a declaration (or anything it reaches through a same-file helper or
 * an import) answers a shared cache. `variantHeaders()` in the media optimizer
 * is the case that bypassed the old `publicEdgeCache()`-only scan (#2693): it
 * emitted `s-maxage` and `CDN-Cache-Control` without calling the helper.
 */
const SHARED_CACHE_HEADER = /\bs-maxage\b|\bCDN-Cache-Control\b/i;

function emitsPublicCacheIn(file, name, repoRoot, seen) {
  const key = `${file}\0${name}`;
  if (seen.has(key)) return false;
  seen.add(key);

  const declarations = declarationsOf(file);
  const block = declarations.get(name);
  if (!block) return false;
  const code = stripComments(block);
  if (/\bpublicEdgeCache\s*\(/.test(code) || SHARED_CACHE_HEADER.test(code)) return true;

  const imports = importsOf(file, repoRoot);
  for (const [local, info] of imports) {
    if (!new RegExp(`\\b${escapeRegExp(local)}\\b`).test(code)) continue;
    if (info.imported === 'publicEdgeCache') return true;
    if (emitsPublicCacheIn(info.file, info.imported, repoRoot, seen)) return true;
  }

  for (const [other, otherBlock] of declarations) {
    if (other === name || otherBlock === block) continue;
    if (!new RegExp(`\\b${escapeRegExp(other)}\\b`).test(code)) continue;
    if (emitsPublicCacheIn(file, other, repoRoot, seen)) return true;
  }

  return false;
}

/**
 * Every public `/api/` GET route whose handler reaches a shared-cache answer:
 * `publicEdgeCache()`, an `s-maxage` header, or `CDN-Cache-Control`.
 *
 * Rule 4 only names `/api/**` (the internal app routes under `/cards/api`,
 * `/linksnap/api`, etc. are separate products with their own edge posture), so
 * the scan is scoped to the same manifest namespace.
 */
export function publicEdgeCacheRoutes(repoRoot = ROOT) {
  const appDir = join(repoRoot, 'app');
  const routes = [];
  for (const file of routeFiles(repoRoot)) {
    const route = routePatternOf(file, appDir);
    if (!route.startsWith('/api/')) continue;
    const declarations = declarationsOf(file);
    const get = declarations.get('GET');
    if (!get) continue;
    if (!emitsPublicCacheIn(file, 'GET', repoRoot, new Set())) continue;
    routes.push({
      route,
      file: relative(repoRoot, file).split(sep).join('/'),
    });
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route));
}

function hasGetExport(file) {
  if (!existsSync(file)) return false;
  return declarationsOf(file).has('GET');
}

export function validateEdgeApi({ manifest, repoRoot = ROOT, probes = null, docs = undefined }) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.reads)) {
    return ['perf/edge-api.json: needs a `reads` array'];
  }
  if (manifest.schemaVersion !== 1) {
    errors.push('perf/edge-api.json: schemaVersion must be 1');
  }

  const seenRoutes = new Set();
  const seenSamples = new Set();

  manifest.reads.forEach((read, index) => {
    const where = `perf/edge-api.json reads[${index}]`;
    if (!read || typeof read !== 'object' || Array.isArray(read)) {
      errors.push(`${where}: must be an object`);
      return;
    }

    const route = read.route;
    if (typeof route !== 'string' || !route.startsWith('/api/') || route.includes('?')) {
      errors.push(`${where}: route must be an /api/ route pattern without a query`);
      return;
    }
    if (seenRoutes.has(route)) errors.push(`${where}: duplicate route ${route}`);
    seenRoutes.add(route);

    if (typeof read.who !== 'string' || read.who.trim().length === 0) {
      errors.push(`${where}: who must describe the reader it serves`);
    }
    if (!(
      (typeof read.sMaxAge === 'number' && Number.isFinite(read.sMaxAge)) ||
      (typeof read.sMaxAge === 'string' && read.sMaxAge.trim().length > 0)
    )) {
      errors.push(`${where}: sMaxAge must say what the origin promises`);
    }

    const sample = read.sample;
    const sampleFrom = read.sampleFrom;
    const hasSample = typeof sample === 'string' && sample.trim().length > 0;
    const hasSampleFrom = typeof sampleFrom === 'string' && sampleFrom.trim().length > 0;

    if (hasSample && hasSampleFrom) {
      errors.push(`${where}: give either sample or sampleFrom, not both`);
    }

    if (hasSampleFrom) {
      if (!sampleFrom.startsWith('/') || /[\[\]]/.test(sampleFrom)) {
        errors.push(`${where}: sampleFrom must be a concrete public path check:edge can fetch`);
      }
    } else if (!hasSample) {
      errors.push(
        `${where}: needs a sample URL or a sampleFrom page check:edge can discover the probe from`
      );
    }

    if (hasSample) {
      if (!sample.startsWith('/')) {
        errors.push(`${where}: sample must be a concrete path check:edge can probe`);
      } else {
        const pathname = sample.split('?')[0];
        if (/[\[\]]/.test(pathname)) {
          errors.push(`${where}: sample ${sample} is a route pattern, not a concrete path`);
        } else if (!matchesEdgeRoute(route, pathname)) {
          errors.push(`${where}: sample ${sample} does not belong to route ${route}`);
        }
        if (seenSamples.has(sample)) errors.push(`${where}: duplicate sample ${sample}`);
        seenSamples.add(sample);
      }
    }

    if (read.probe === false) {
      if (typeof read.probeNote !== 'string' || read.probeNote.trim().length === 0) {
        errors.push(`${where}: a read with probe: false needs a probeNote`);
      }
    } else if (read.probe !== undefined && read.probe !== true) {
      errors.push(`${where}: probe must be true or false when present`);
    }

    if (read.vary !== undefined) {
      const headers = Array.isArray(read.vary) ? read.vary : [read.vary];
      if (
        headers.length === 0 ||
        headers.some(
          (header) =>
            typeof header !== 'string' || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(header.trim())
        )
      ) {
        errors.push(`${where}: vary must list header names the cache key includes`);
      }
    }

    if (/\[[^\]]+\]/.test(route)) {
      if (!dynamicRouteShape(route)) {
        errors.push(`${where}: a dynamic route must end in one [param] segment`);
      } else {
        const expected = staticSiblingRoutes(route, repoRoot, manifest);
        const declared = Array.isArray(read.exclude) ? read.exclude : [];
        if (read.exclude !== undefined && !Array.isArray(read.exclude)) {
          errors.push(`${where}: exclude must be an array of sibling paths`);
        }
        for (const path of declared) {
          if (typeof path !== 'string' || !path.startsWith('/api/') || path.includes('?')) {
            errors.push(`${where}: exclude entry ${JSON.stringify(path)} must be an /api/ path`);
          }
        }
        const unique = [...new Set(declared.filter((path) => typeof path === 'string'))];
        const missing = expected.filter((path) => !unique.includes(path));
        const extra = unique.filter((path) => !expected.includes(path));
        if (missing.length > 0) {
          errors.push(
            `${where}: ${route} must exclude its non-public static siblings: ${missing.join(', ')}`
          );
        }
        if (extra.length > 0) {
          errors.push(
            `${where}: exclude names ${extra.join(', ')} which is not a non-public static sibling under ${route}`
          );
        }
        if (unique.length !== declared.length) {
          errors.push(`${where}: exclude has duplicate entries`);
        }
      }
    } else if (read.exclude !== undefined) {
      errors.push(`${where}: exclude is only for a dynamic route`);
    }

    const routeFile = join(repoRoot, 'app', ...route.slice(1).split('/'), 'route.ts');
    if (!existsSync(routeFile)) {
      errors.push(`${where}: ${route} has no route.ts at ${relative(repoRoot, routeFile)}`);
    } else if (!hasGetExport(routeFile)) {
      errors.push(`${where}: ${route} does not export a GET handler`);
    }
  });

  for (const { route } of publicEdgeCacheRoutes(repoRoot)) {
    const row = manifest.reads.find((read) => read?.route === route);
    if (!row) {
      errors.push(
        `${route} emits a shared-cache answer (publicEdgeCache(), s-maxage or CDN-Cache-Control) but has no perf/edge-api.json row — add its probe so check:edge tests it and Rule 4 names it`
      );
    } else if (
      row.probe === false ||
      !(
        (typeof row.sample === 'string' && row.sample.trim().length > 0) ||
        (typeof row.sampleFrom === 'string' && row.sampleFrom.trim().length > 0)
      )
    ) {
      errors.push(
        `${route} emits a shared-cache answer (publicEdgeCache(), s-maxage or CDN-Cache-Control) but its perf/edge-api.json row has no probe`
      );
    }
  }

  if (probes) {
    const publicProbes = new Set(probes.public ?? []);
    const privateProbes = new Set(probes.private ?? []);
    const discoveredProbes = new Set(probes.discovered ?? []);
    for (const row of manifest.reads) {
      if (!row || typeof row !== 'object') continue;
      if (typeof row.sample === 'string') {
        if (row.probe !== false && !publicProbes.has(row.sample)) {
          errors.push(
            `perf/edge-api.json lists ${row.sample}, but PUBLIC_PATHS in scripts/check-edge-cache.mjs never probes it`
          );
        }
        if (privateProbes.has(row.sample)) {
          errors.push(
            `perf/edge-api.json lists ${row.sample}, but PRIVATE_PATHS in scripts/check-edge-cache.mjs says it must never be cached`
          );
        }
      } else if (typeof row.sampleFrom === 'string' && row.probe !== false) {
        if (!discoveredProbes.has(row.route)) {
          errors.push(
            `perf/edge-api.json discovers ${row.route} from ${row.sampleFrom}, but scripts/check-edge-cache.mjs never discovers and probes it`
          );
        }
      }
    }
  }

  if (typeof docs === 'string') {
    try {
      if (applyEdgeApiDocs(docs, manifest) !== docs) {
        errors.push(
          `${EDGE_API_DOC}: the Rule 4 expression or table is stale — run \`npm run check:surfaces -- --write\``
        );
      }
    } catch (error) {
      errors.push(`${EDGE_API_DOC}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return errors;
}

/** Read the manifest from a repo root. */
export function loadEdgeApiManifest(repoRoot = ROOT) {
  return JSON.parse(readFileSync(join(repoRoot, EDGE_API_FILE), 'utf8'));
}
