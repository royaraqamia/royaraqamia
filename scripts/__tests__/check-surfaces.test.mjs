import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  dynamicMarker,
  matchSurfaces,
  pageRoutes,
  renderMarkdown,
  routeSources,
  stripComments,
  toRoute,
  validate,
} from '../check-surfaces.mjs';

/** A throwaway `app/` tree, so a test never depends on the real one. */
function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'surfaces-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const surface = (overrides = {}) => ({
  id: 'surface',
  routes: ['/one'],
  owner: 'static',
  read: 'swr',
  write: 'none',
  shell: 'precached',
  specs: [],
  ungated: 'no spec yet',
  ...overrides,
});

describe('page route derivation', () => {
  it('drops route groups, ignores route handlers, and keeps dynamic segments', () => {
    expect(toRoute('account/(app)/plan')).toBe('/account/plan');
    expect(toRoute('')).toBe('/');

    const root = makeRepo({
      'app/page.tsx': '',
      'app/(group)/inside/page.tsx': '',
      'app/community/[slug]/page.tsx': '',
      'app/api/rates/route.ts': '',
    });

    expect(pageRoutes(join(root, 'app'))).toEqual(['/', '/community/[slug]', '/inside']);
  });
});

describe('surface matching', () => {
  const surfaces = [
    surface({ id: 'admin', routes: [], prefix: '/admin' }),
    surface({ id: 'admin-news', routes: ['/admin/news'] }),
    surface({ id: 'account', routes: ['/account'] }),
  ];

  it('lets an exact route beat a prefix', () => {
    expect(matchSurfaces('/admin/news', surfaces).map((s) => s.id)).toEqual(['admin-news']);
  });

  it('lets the longest prefix win', () => {
    const deep = [...surfaces, surface({ id: 'admin-plans', routes: [], prefix: '/admin/plans' })];
    expect(matchSurfaces('/admin/plans/x', deep).map((s) => s.id)).toEqual(['admin-plans']);
  });

  it('reports a route no surface claims', () => {
    expect(matchSurfaces('/unclaimed', surfaces)).toEqual([]);
  });
});

describe('prerenderability', () => {
  it('keeps a URL inside a string while dropping comments', () => {
    const source = ['// cookies()', '/* headers() */', "const u = 'https://x/y';"].join('\n');
    expect(stripComments(source)).not.toContain('cookies()');
    expect(stripComments(source)).not.toContain('headers()');
    expect(stripComments(source)).toContain('https://x/y');
  });

  it('flags the awaited server prop', () => {
    const root = makeRepo({ 'app/feed/page.tsx': 'const q = await searchParams;' });
    expect(dynamicMarker(routeSources('/feed', join(root, 'app')))?.marker).toBe(
      'await searchParams'
    );
  });

  it('does not flag a comment or a client hook', () => {
    const root = makeRepo({
      'app/static/page.tsx': [
        '/** No `cookies()` call exists in this subtree any more. */',
        'export default function Page() { return null; }',
      ].join('\n'),
      'app/client/page.tsx': [
        "'use client';",
        "import { useSearchParams } from 'next/navigation';",
        'const params = useSearchParams();',
      ].join('\n'),
    });
    expect(dynamicMarker(routeSources('/static', join(root, 'app')))).toBeNull();
    expect(dynamicMarker(routeSources('/client', join(root, 'app')))).toBeNull();
  });

  it('reads a layout above the page, because it decides the mode too', () => {
    const root = makeRepo({
      'app/section/layout.tsx': 'const jar = cookies();',
      'app/section/page.tsx': 'export default function Page() { return null; }',
    });
    expect(dynamicMarker(routeSources('/section', join(root, 'app')))?.marker).toBe('cookies()');
  });
});

describe('matrix validation', () => {
  it('rejects a route with no surface, a claim that cannot be precached, and a missing spec', () => {
    const root = makeRepo({
      'app/one/page.tsx': 'export default function Page() { return null; }',
      'app/feed/page.tsx': 'const q = await searchParams;',
    });

    const errors = validate({
      matrix: {
        defaultUngated: 'later',
        surfaces: [
          surface({ id: 'one', routes: ['/one'], specs: ['e2e/missing.spec.ts'] }),
          surface({ id: 'feed', routes: ['/feed'], shell: 'precached' }),
        ],
      },
      repoRoot: root,
      routes: ['/one', '/feed', '/unclaimed'],
    });

    expect(errors.some((error) => error.includes('/unclaimed'))).toBe(true);
    expect(errors.some((error) => error.includes('await searchParams'))).toBe(true);
    expect(errors.some((error) => error.includes('e2e/missing.spec.ts'))).toBe(true);
  });

  it('demands a paint budget or an ungated reason', () => {
    const root = makeRepo({ 'app/one/page.tsx': '' });
    const errors = validate({
      matrix: { surfaces: [surface({ ungated: undefined })] },
      repoRoot: root,
      routes: ['/one'],
    });
    expect(errors.some((error) => error.includes('paint budget'))).toBe(true);
  });

  it('demands a weight sample for a dynamic route the live gate must price', () => {
    const root = makeRepo({ 'app/post/[slug]/page.tsx': '' });
    const errors = validate({
      matrix: { surfaces: [surface({ routes: ['/post/[slug]'] })] },
      repoRoot: root,
      routes: ['/post/[slug]'],
    });
    expect(errors.some((error) => error.includes('weightSamples'))).toBe(true);

    const withSample = validate({
      matrix: {
        weightSamples: { '/post/[slug]': '/post/first' },
        surfaces: [surface({ routes: ['/post/[slug]'] })],
      },
      repoRoot: root,
      routes: ['/post/[slug]'],
    });
    expect(withSample).toEqual([]);
  });

  it('accepts a list of weight samples and rejects an empty list', () => {
    const root = makeRepo({ 'app/post/[slug]/page.tsx': '' });
    const matrix = {
      weightSamples: { '/post/[slug]': ['/post/first', '/post/last'] },
      surfaces: [surface({ routes: ['/post/[slug]'] })],
    };
    const routes = ['/post/[slug]'];
    expect(validate({ matrix, repoRoot: root, routes })).toEqual([]);

    const empty = validate({
      matrix: { ...matrix, weightSamples: { '/post/[slug]': [] } },
      repoRoot: root,
      routes,
    });
    expect(empty.some((error) => error.includes('weightSamples'))).toBe(true);
  });

  it('fails a sample that is a static sibling page, and takes a marked sample page (#1875)', () => {
    const root = makeRepo({
      'app/post/[slug]/page.tsx': '',
      'app/post/new/page.tsx': 'export default function NewPage() { return null; }',
    });
    const matrix = {
      weightSamples: { '/post/[slug]': '/post/new' },
      // The sample page is a route of the same surface, as the cards sample is.
      surfaces: [surface({ routes: ['/post/[slug]', '/post/new'] })],
    };
    const routes = ['/post/[slug]', '/post/new'];

    // The static page wins over the segment in Next's route table, so the
    // sample would price a different document — the `/chats/new` regression.
    const shadowed = validate({ matrix, repoRoot: root, routes });
    expect(shadowed.some((error) => error.includes('static page'))).toBe(true);

    // A deliberate sample page (#2356) declares the pattern it stands for.
    writeFileSync(
      join(root, 'app/post/new/page.tsx'),
      '// weight-sample: /post/[slug]\nexport default function NewPage() { return null; }'
    );
    expect(validate({ matrix, repoRoot: root, routes })).toEqual([]);
  });

  it('ties a paint key to a budget the gate actually runs', () => {
    const root = makeRepo({
      'app/one/page.tsx': '',
      'perf/paint-budget.json': JSON.stringify({ version: 1, surfaces: [{ id: 'one' }] }),
    });

    expect(
      validate({
        matrix: { surfaces: [surface({ paint: 'one' })] },
        repoRoot: root,
        routes: ['/one'],
      })
    ).toEqual([]);

    const errors = validate({
      matrix: { surfaces: [surface({ paint: 'missing' })] },
      repoRoot: root,
      routes: ['/one'],
    });
    expect(errors.some((error) => error.includes('paint budget "missing"'))).toBe(true);
  });
});

describe('rendered table', () => {
  it('is stable, marked generated, and shows ungated rows as such', () => {
    const matrix = {
      defaultUngated: 'later',
      surfaces: [surface({ id: 'one', specs: [] }), surface({ id: 'two', routes: ['/two'] })],
    };
    const markdown = renderMarkdown(matrix);
    expect(markdown).toContain('Generated by scripts/check-surfaces.mjs');
    expect(markdown).toContain('| `one` | `/one` |');
    expect(markdown).toContain('_ungated_');
    expect(renderMarkdown(matrix)).toBe(markdown);
  });
});
