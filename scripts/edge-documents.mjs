import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Rule 1 of the Cloudflare Cache Rules, generated from `perf/surfaces.json`.
 *
 * The public-document expression in `docs/edge-cache.md` used to be a third
 * hand-kept copy of the edge decision beside the matrix and the probe list, so
 * `/calculator` and `/migrate` could be marked `edge: public` in the matrix and
 * still answer `cf-cache-status: DYNAMIC` (#2729). The matrix already owns the
 * verdict (`public`, `private` or `never`); this module projects its public
 * rows into the Rule 1 expression and table, with explicit prefix exceptions
 * for namespaces the rule must not widen into (`/quran/api/`, a private
 * sibling such as `/community/following`). The dashboard application stays a
 * manual step, and `npm run check:edge` is the live regression test.
 */

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EDGE_DOCUMENTS_DOC = 'docs/edge-cache.md';

export const DOCUMENTS_EXPRESSION_START = '<!-- edge-documents:expression:start -->';
export const DOCUMENTS_EXPRESSION_END = '<!-- edge-documents:expression:end -->';
export const DOCUMENTS_TABLE_START = '<!-- edge-documents:table:start -->';
export const DOCUMENTS_TABLE_END = '<!-- edge-documents:table:end -->';

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The edge verdict a surface gives one of its routes, string or per-route map. */
function verdictFor(surface, route) {
  if (typeof surface?.edge === 'string') return surface.edge;
  if (!surface?.edge || typeof surface.edge !== 'object' || Array.isArray(surface.edge)) {
    return undefined;
  }
  return surface.edge[route];
}

/** A route with its query stripped: `/?tab=/quran` is the `/` document. */
function pathnameOf(route) {
  return String(route).split('?')[0] || '/';
}

const DYNAMIC_SEGMENT = /^\[[^\]]+\]$/;

/**
 * The public documents the matrix declares, in matrix order, deduplicated by
 * pathname. Query variants (`/?tab=…`) collapse onto `/`; dynamic patterns keep
 * their `[param]` segments so the expression can project them to prefixes.
 */
export function publicDocumentRoutes(matrix) {
  const seen = new Set();
  const rows = [];
  for (const surface of matrix?.surfaces ?? []) {
    for (const route of surface.routes ?? []) {
      if (verdictFor(surface, route) !== 'public') continue;
      const pathname = pathnameOf(route);
      if (seen.has(pathname)) continue;
      seen.add(pathname);
      rows.push({ surfaceId: surface.id, pathname, dynamic: /\[[^\]]+\]/.test(pathname) });
    }
  }
  return rows;
}

/** The prefix a public dynamic route projects to, e.g. `/quran/[surah]` → `/quran/`. */
function prefixOf(pathname) {
  const segments = pathname.split('/');
  const index = segments.findIndex((segment) => DYNAMIC_SEGMENT.test(segment));
  if (index <= 0) return null;
  if (segments.slice(index + 1).some((segment) => DYNAMIC_SEGMENT.test(segment))) return null;
  return `${segments.slice(0, index).join('/')}/`;
}

/** Every non-public exact route in the matrix, so a prefix cannot widen over it. */
function nonPublicPathnames(matrix) {
  const paths = new Set();
  for (const surface of matrix?.surfaces ?? []) {
    for (const route of surface.routes ?? []) {
      if (verdictFor(surface, route) === 'public') continue;
      const pathname = pathnameOf(route);
      if (!/\[[^\]]+\]/.test(pathname)) paths.add(pathname);
    }
  }
  return paths;
}

/** The public paths the expression matches exactly. */
export function edgeDocumentExactPaths(matrix) {
  return [
    ...new Set(
      publicDocumentRoutes(matrix)
        .filter((row) => !row.dynamic)
        .map((row) => row.pathname)
    ),
  ].sort();
}

/** The public prefixes and the exceptions each one excludes. */
export function edgeDocumentPrefixes(matrix) {
  const declared = matrix?.edgeDocuments?.prefixExceptions ?? {};
  const privatePaths = nonPublicPathnames(matrix);
  const raw = new Map();

  for (const row of publicDocumentRoutes(matrix)) {
    if (!row.dynamic) continue;
    const prefix = prefixOf(row.pathname);
    if (!prefix) continue;
    if (!raw.has(prefix)) raw.set(prefix, new Set());
  }

  const prefixes = [...raw.keys()].sort();
  const kept = prefixes.filter(
    (prefix) => !prefixes.some((other) => other !== prefix && prefix.startsWith(other))
  );

  return kept.map((prefix) => {
    const excludes = new Set();
    for (const path of privatePaths) {
      if (path.startsWith(prefix)) excludes.add(path);
    }
    const explicit = declared[prefix];
    if (Array.isArray(explicit)) {
      for (const path of explicit) {
        if (typeof path === 'string' && path.length > 0) excludes.add(path);
      }
    }
    return { prefix, exclude: [...excludes].sort() };
  });
}

/** The Cloudflare Rule 1 expression rendered from the matrix. */
export function edgeDocumentExpression(matrix) {
  const exact = edgeDocumentExactPaths(matrix);
  const clauses = [];

  const root = exact.includes('/');
  const rest = root ? exact.filter((path) => path !== '/') : exact;
  if (root) clauses.push('http.request.uri.path eq "/"');
  if (rest.length === 1) clauses.push(`http.request.uri.path eq ${JSON.stringify(rest[0])}`);
  else if (rest.length > 1) {
    clauses.push(
      `http.request.uri.path in {${rest.map((path) => JSON.stringify(path)).join(' ')}}`
    );
  }

  for (const { prefix, exclude } of edgeDocumentPrefixes(matrix)) {
    const match = `starts_with(http.request.uri.path, ${JSON.stringify(prefix)})`;
    if (exclude.length === 0) {
      clauses.push(match);
    } else {
      clauses.push(
        `(${match} and ${exclude
          .map((path) => `not starts_with(http.request.uri.path, ${JSON.stringify(path)})`)
          .join(' and ')})`
      );
    }
  }

  return `(http.request.method eq "GET" and (${clauses.join(' or ')}))`;
}

/** A path as the table displays it: `/community/[slug]` → `/community/<slug>`. */
function displayPath(pathname) {
  return pathname.replace(/\[([^\]]+)\]/g, '<$1>');
}

/** The Markdown table rendered from the public rows, padded the way Prettier aligns it. */
export function edgeDocumentTable(matrix) {
  const metadata = matrix?.edgeDocuments?.routes ?? {};
  const rows = publicDocumentRoutes(matrix).map((row) => {
    const meta = metadata[row.pathname];
    const what =
      meta && typeof meta.what === 'string' && meta.what.length > 0
        ? meta.what
        : `surface \`${row.surfaceId}\``;
    const ttl =
      meta && typeof meta.ttl === 'string' && meta.ttl.length > 0 ? meta.ttl : 'origin `s-maxage`';
    return [`\`${displayPath(row.pathname)}\``, what, ttl];
  });
  const table = [['Path', 'What it is', 'Origin TTL'], ...rows];
  const widths = table[0].map((_, index) => Math.max(...table.map((row) => row[index].length)));
  const line = (cells) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  const separator = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
  return [line(table[0]), separator, ...rows.map(line)].join('\n');
}

function expressionBlock(matrix) {
  return `\`\`\`text\n${edgeDocumentExpression(matrix)}\n\`\`\``;
}

function replaceBlock(text, start, end, body) {
  const pattern = new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}`);
  if (!pattern.test(text)) throw new Error(`missing ${start} … ${end} markers`);
  return text.replace(pattern, () => `${start}\n\n${body}\n\n${end}`);
}

/** Rewrite the two generated blocks in `docs/edge-cache.md` from the matrix. */
export function applyEdgeDocumentDocs(docText, matrix) {
  let next = replaceBlock(
    docText,
    DOCUMENTS_EXPRESSION_START,
    DOCUMENTS_EXPRESSION_END,
    expressionBlock(matrix)
  );
  next = replaceBlock(next, DOCUMENTS_TABLE_START, DOCUMENTS_TABLE_END, edgeDocumentTable(matrix));
  return next;
}

export function writeEdgeDocumentDocs(repoRoot, matrix) {
  const path = join(repoRoot, EDGE_DOCUMENTS_DOC);
  const current = readFileSync(path, 'utf8');
  const next = applyEdgeDocumentDocs(current, matrix);
  if (next === current) return false;
  writeFileSync(path, next);
  return true;
}

/** Validate the explicit prefix exceptions and the generated document blocks. */
export function validateEdgeDocuments({ matrix, docs = null }) {
  const errors = [];
  const config = matrix?.edgeDocuments;
  if (
    config !== undefined &&
    (config === null || typeof config !== 'object' || Array.isArray(config))
  ) {
    return ['perf/surfaces.json: edgeDocuments must be an object'];
  }

  const declared = config?.prefixExceptions;
  if (declared !== undefined) {
    if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
      errors.push(
        'perf/surfaces.json: edgeDocuments.prefixExceptions must be a prefix → paths map'
      );
    } else {
      const prefixes = new Set(edgeDocumentPrefixes(matrix).map((entry) => entry.prefix));
      const publicPaths = new Set(
        publicDocumentRoutes(matrix)
          .filter((row) => !row.dynamic)
          .map((row) => row.pathname)
      );
      for (const [prefix, paths] of Object.entries(declared)) {
        if (!prefixes.has(prefix)) {
          errors.push(
            `perf/surfaces.json: edgeDocuments.prefixExceptions names ${prefix}, which is not a prefix of a public dynamic route`
          );
        }
        if (!Array.isArray(paths) || paths.length === 0) {
          errors.push(
            `perf/surfaces.json: edgeDocuments.prefixExceptions ${prefix} must list the path prefixes it excludes`
          );
          continue;
        }
        for (const path of paths) {
          if (typeof path !== 'string') {
            errors.push(
              `perf/surfaces.json: edgeDocuments.prefixExceptions ${prefix} lists ${JSON.stringify(path)}, which is not under ${prefix}`
            );
          } else if (publicPaths.has(path)) {
            errors.push(
              `perf/surfaces.json: edgeDocuments.prefixExceptions ${prefix} excludes ${path}, which is marked edge: public`
            );
          } else if (!path.startsWith(prefix)) {
            errors.push(
              `perf/surfaces.json: edgeDocuments.prefixExceptions ${prefix} lists ${JSON.stringify(path)}, which is not under ${prefix}`
            );
          }
        }
      }
    }
  }

  if (typeof docs === 'string') {
    try {
      if (applyEdgeDocumentDocs(docs, matrix) !== docs) {
        errors.push(
          `${EDGE_DOCUMENTS_DOC}: the Rule 1 expression or table is stale — run \`npm run check:surfaces -- --write\``
        );
      }
    } catch (error) {
      errors.push(
        `${EDGE_DOCUMENTS_DOC}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  return errors;
}

/** Read the matrix from a repo root. */
export function loadSurfaceMatrix(repoRoot = ROOT) {
  return JSON.parse(readFileSync(join(repoRoot, 'perf', 'surfaces.json'), 'utf8'));
}

export function edgeDocumentsDocExists(repoRoot = ROOT) {
  return existsSync(join(repoRoot, EDGE_DOCUMENTS_DOC));
}
