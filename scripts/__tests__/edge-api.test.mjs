import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  EXPRESSION_END,
  EXPRESSION_START,
  ROOT,
  TABLE_END,
  TABLE_START,
  applyEdgeApiDocs,
  edgeApiDiscoveryRows,
  edgeApiExpression,
  edgeApiProbePaths,
  edgeApiTable,
  loadEdgeApiManifest,
  publicEdgeCacheRoutes,
  validateEdgeApi,
} from '../edge-api.mjs';
import { DISCOVERED_PROBE_ROUTES, PRIVATE_PATHS, PUBLIC_PATHS } from '../check-edge-cache.mjs';

/** A throwaway repo tree, so the route scan never depends on the real one. */
function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'edge-api-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const manifest = (reads) => ({ schemaVersion: 1, reads });
const row = (overrides = {}) => ({
  route: '/api/one',
  sample: '/api/one',
  who: 'the reader',
  sMaxAge: 300,
  ...overrides,
});

const blankDocs = [EXPRESSION_START, EXPRESSION_END, '', TABLE_START, TABLE_END, ''].join('\n');

const docsFor = (value) => applyEdgeApiDocs(blankDocs, value);

describe('edge API manifest rendering', () => {
  it('renders exact routes as equality and dynamic routes as Free-plan single-segment matches', () => {
    const value = manifest([
      row(),
      row({
        route: '/api/community/[slug]',
        sample: '/api/community/post-3',
        exclude: ['/api/community/following', '/api/community/posts'],
      }),
    ]);

    const expression = edgeApiExpression(value);
    expect(expression).toContain('http.request.method eq "GET"');
    expect(expression).toContain('http.request.uri.path eq "/api/one"');
    expect(expression).toContain('starts_with(http.request.uri.path, "/api/community/")');
    expect(expression).toContain('not ends_with(http.request.uri.path, "/")');
    expect(expression).toContain('not (substring(http.request.uri.path, 15) contains "/")');
    expect(expression).toContain(
      'not http.request.uri.path in {"/api/community/following" "/api/community/posts"}'
    );
    expect(expression).not.toContain('matches');
    expect(edgeApiProbePaths(value)).toEqual(['/api/one', '/api/community/post-3']);
  });

  it('omits a row marked probe: false from the check:edge probe list', () => {
    const value = manifest([
      row(),
      row({
        route: '/api/series',
        sample: '/api/series?code=USD',
        probe: false,
        probeNote: 'PUBLIC_CACHEABLE has no s-maxage',
      }),
    ]);
    expect(edgeApiProbePaths(value)).toEqual(['/api/one']);
  });

  it('renders a Prettier-aligned table and rewrites the generated document blocks', () => {
    const value = manifest([
      row(),
      row({
        route: '/api/community/[slug]',
        sample: '/api/community/post-3',
        who: 'the post screen',
      }),
    ]);
    const table = edgeApiTable(value);

    expect(table).toMatch(/\| Path\s+\| Who reads it\s+\| `s-maxage` \| Vary \|/);
    expect(table).toContain('| `/api/one`');
    expect(table).toContain('| `/api/community/[slug]`');
    expect(applyEdgeApiDocs(blankDocs, value)).toContain(edgeApiExpression(value));
    expect(applyEdgeApiDocs(blankDocs, value)).toContain(table);
  });
});

describe('edge API manifest validation', () => {
  it('fails a GET route that calls publicEdgeCache() without a manifest row (#2570)', () => {
    const root = makeRepo({
      'app/api/new/route.ts':
        "import { publicEdgeCache } from '@/backend/transport/cache-policy';\n" +
        'export async function GET() {\n' +
        '  return jsonResult(200, {}, { headers: publicEdgeCache(300) });\n' +
        '}\n',
    });
    const value = manifest([]);
    const errors = validateEdgeApi({
      manifest: value,
      repoRoot: root,
      docs: docsFor(value),
    });

    expect(
      errors.some((error) => error.includes('/api/new') && error.includes('publicEdgeCache()'))
    ).toBe(true);
  });

  it('follows a controller the route imports, and does not blame a sibling function', () => {
    const root = makeRepo({
      'app/api/post/[slug]/route.ts':
        "import { getPost } from '@/backend/controllers/post';\n" +
        'export async function GET(_req, { params }) {\n' +
        '  return getPost(params.slug);\n' +
        '}\n',
      'app/api/post/other/route.ts':
        "import { other } from '@/backend/controllers/post';\n" +
        'export async function GET() {\n' +
        '  return other();\n' +
        '}\n',
      'backend/controllers/post.ts':
        "import { NO_STORE, publicEdgeCache } from '@/backend/transport/cache-policy';\n" +
        'export async function getPost(_slug) {\n' +
        '  return { headers: publicEdgeCache(300) };\n' +
        '}\n' +
        'export async function other() {\n' +
        '  return { headers: NO_STORE };\n' +
        '}\n',
    });

    expect(publicEdgeCacheRoutes(root).map((entry) => entry.route)).toEqual(['/api/post/[slug]']);

    const missing = manifest([]);
    const missingErrors = validateEdgeApi({
      manifest: missing,
      repoRoot: root,
      docs: docsFor(missing),
    });
    expect(missingErrors.some((error) => error.includes('/api/post/[slug]'))).toBe(true);

    const declared = manifest([
      row({
        route: '/api/post/[slug]',
        sample: '/api/post/first',
        exclude: ['/api/post/other'],
      }),
    ]);
    expect(
      validateEdgeApi({ manifest: declared, repoRoot: root, docs: docsFor(declared) })
    ).toEqual([]);
  });

  it('demands each non-public static sibling in a dynamic route exclude (#2570)', () => {
    const root = makeRepo({
      'app/api/post/[slug]/route.ts': 'export async function GET() {\n  return null;\n}\n',
      'app/api/post/other/route.ts': 'export async function GET() {\n  return null;\n}\n',
    });
    const missing = manifest([row({ route: '/api/post/[slug]', sample: '/api/post/first' })]);
    const errors = validateEdgeApi({
      manifest: missing,
      repoRoot: root,
      docs: docsFor(missing),
    });
    expect(
      errors.some(
        (error) =>
          error.includes('must exclude its non-public static siblings') &&
          error.includes('/api/post/other')
      )
    ).toBe(true);

    const stale = manifest([
      row({
        route: '/api/post/[slug]',
        sample: '/api/post/first',
        exclude: ['/api/post/other', '/api/post/gone'],
      }),
    ]);
    const staleErrors = validateEdgeApi({
      manifest: stale,
      repoRoot: root,
      docs: docsFor(stale),
    });
    expect(staleErrors.some((error) => error.includes('/api/post/gone'))).toBe(true);
  });

  it('refuses a non-concrete sample, a wrong segment count and an unexplained probe: false', () => {
    const root = makeRepo({
      'app/api/post/[slug]/route.ts': 'export async function GET() {\n  return null;\n}\n',
    });
    const value = manifest([
      row({ route: '/api/post/[slug]', sample: '/api/post/[slug]' }),
      row({ route: '/api/post/[slug]/review', sample: '/api/post/first' }),
      row({ route: '/api/other', sample: '/api/other', probe: false }),
    ]);
    const errors = validateEdgeApi({
      manifest: value,
      repoRoot: root,
      docs: docsFor(value),
    });

    expect(errors.some((error) => error.includes('not a concrete path'))).toBe(true);
    expect(errors.some((error) => error.includes('does not belong to route'))).toBe(true);
    expect(errors.some((error) => error.includes('needs a probeNote'))).toBe(true);
  });

  it('ties manifest samples to the check:edge public and private lists', () => {
    const root = makeRepo({
      'app/api/one/route.ts': 'export async function GET() {\n  return null;\n}\n',
    });
    const value = manifest([row()]);
    const errors = validateEdgeApi({
      manifest: value,
      repoRoot: root,
      docs: docsFor(value),
      probes: { public: [], private: ['/api/one'] },
    });

    expect(errors.some((error) => error.includes('never probes it'))).toBe(true);
    expect(errors.some((error) => error.includes('PRIVATE_PATHS'))).toBe(true);
  });

  it('fails a stale edge-cache document, and --write rewrites the blocks', () => {
    const root = makeRepo({
      'app/api/one/route.ts': 'export async function GET() {\n  return null;\n}\n',
      'docs/edge-cache.md': blankDocs,
    });
    const value = manifest([row()]);

    const stale = validateEdgeApi({ manifest: value, repoRoot: root, docs: blankDocs });
    expect(stale.some((error) => error.includes('docs/edge-cache.md'))).toBe(true);

    const fixed = applyEdgeApiDocs(blankDocs, value);
    writeFileSync(join(root, 'docs', 'edge-cache.md'), fixed);
    expect(
      validateEdgeApi({
        manifest: value,
        repoRoot: root,
        docs: readFileSync(join(root, 'docs', 'edge-cache.md'), 'utf8'),
      })
    ).toEqual([]);
  });

  it('fails a GET route that emits s-maxage/CDN-Cache-Control outside publicEdgeCache (#2693)', () => {
    const root = makeRepo({
      'app/api/media/optimize/route.ts':
        'const CACHE_SECONDS = 604800;\n' +
        'function variantHeaders() {\n' +
        '  return {\n' +
        "    'Cache-Control': `public, max-age=86400, s-maxage=${CACHE_SECONDS}`,\n" +
        "    'CDN-Cache-Control': `public, max-age=${CACHE_SECONDS}`,\n" +
        '  };\n' +
        '}\n' +
        'export const GET = defineStreamRoute({}, {\n' +
        '  handler: async () => new Response(null, { headers: variantHeaders() }),\n' +
        '});\n',
    });
    const missing = manifest([]);
    const errors = validateEdgeApi({
      manifest: missing,
      repoRoot: root,
      docs: docsFor(missing),
    });
    expect(publicEdgeCacheRoutes(root).map((entry) => entry.route)).toEqual([
      '/api/media/optimize',
    ]);
    expect(
      errors.some(
        (error) =>
          error.includes('/api/media/optimize') &&
          error.includes('s-maxage') &&
          error.includes('perf/edge-api.json row')
      )
    ).toBe(true);

    const declared = manifest([
      row({
        route: '/api/media/optimize',
        sample: undefined,
        sampleFrom: '/community',
        sMaxAge: 604800,
        vary: ['Accept'],
      }),
    ]);
    expect(
      validateEdgeApi({
        manifest: declared,
        repoRoot: root,
        docs: docsFor(declared),
        probes: { public: [], private: [], discovered: ['/api/media/optimize'] },
      })
    ).toEqual([]);
  });

  it('discovers a probe from a page and fails when check:edge does not discover it (#2693)', () => {
    const root = makeRepo({
      'app/api/media/optimize/route.ts':
        "export async function GET() {\n  return { headers: { 'Cache-Control': 's-maxage=60' } };\n}\n",
    });
    const value = manifest([
      row({
        route: '/api/media/optimize',
        sample: undefined,
        sampleFrom: '/community',
        sMaxAge: 60,
        vary: ['Accept'],
      }),
    ]);

    expect(edgeApiDiscoveryRows(value)).toEqual([
      { route: '/api/media/optimize', from: '/community' },
    ]);
    expect(edgeApiProbePaths(value)).toEqual([]);
    expect(edgeApiTable(value)).toContain('Accept');

    const unprobed = validateEdgeApi({
      manifest: value,
      repoRoot: root,
      docs: docsFor(value),
      probes: { public: [], private: [], discovered: [] },
    });
    expect(unprobed.some((error) => error.includes('never discovers and probes it'))).toBe(true);

    const unlabelled = manifest([
      row({ route: '/api/media/optimize', sample: undefined, sampleFrom: '/community/[slug]' }),
    ]);
    const errors = validateEdgeApi({
      manifest: unlabelled,
      repoRoot: root,
      docs: docsFor(unlabelled),
    });
    expect(
      errors.some((error) => error.includes('sampleFrom must be a concrete public path'))
    ).toBe(true);
  });

  it('passes the real manifest, probes and edge-cache document', () => {
    const value = loadEdgeApiManifest(ROOT);
    const docs = readFileSync(join(ROOT, 'docs', 'edge-cache.md'), 'utf8');
    expect(
      validateEdgeApi({
        manifest: value,
        repoRoot: ROOT,
        docs,
        probes: {
          public: PUBLIC_PATHS,
          private: PRIVATE_PATHS,
          discovered: DISCOVERED_PROBE_ROUTES,
        },
      })
    ).toEqual([]);
  });
});
