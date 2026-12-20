import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  dynamicMarker,
  edgeVerdictAt,
  matchSurfaces,
  matchesRoutePattern,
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
  edge: 'public',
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

  it('demands a budget routes row for every weight sample pattern (#2521)', () => {
    const root = makeRepo({
      'app/post/[slug]/page.tsx': '',
      'perf/budget.json': JSON.stringify({
        default: { fontsGzipKb: 170 },
        routes: {},
      }),
    });
    const matrix = {
      weightSamples: { '/post/[slug]': ['/post/first', '/post/last'] },
      surfaces: [surface({ routes: ['/post/[slug]'] })],
    };
    const routes = ['/post/[slug]'];

    const missing = validate({ matrix, repoRoot: root, routes });
    expect(
      missing.some(
        (error) =>
          error.includes('/post/[slug]') &&
          error.includes('/post/first') &&
          error.includes('/post/last') &&
          error.includes('default is a fallback')
      )
    ).toBe(true);

    writeFileSync(
      join(root, 'perf', 'budget.json'),
      JSON.stringify({ default: {}, routes: { '/post/first': { jsGzipKb: 200 } } })
    );
    const partial = validate({ matrix, repoRoot: root, routes });
    expect(partial.some((error) => error.includes('/post/last'))).toBe(true);

    writeFileSync(
      join(root, 'perf', 'budget.json'),
      JSON.stringify({ default: {}, routes: { '/post/[slug]': { jsGzipKb: 200 } } })
    );
    expect(validate({ matrix, repoRoot: root, routes })).toEqual([]);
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

  it('demands an edge verdict on every surface, and one per route when a surface ships both (#2451)', () => {
    const root = makeRepo({
      'app/one/page.tsx': '',
      'app/two/page.tsx': '',
    });

    const missing = validate({
      matrix: { surfaces: [surface({ edge: undefined })] },
      repoRoot: root,
      routes: ['/one'],
    });
    expect(missing.some((error) => error.includes('no edge verdict'))).toBe(true);

    const partial = validate({
      matrix: {
        surfaces: [surface({ routes: ['/one', '/two'], edge: { '/one': 'public' } })],
      },
      repoRoot: root,
      routes: ['/one', '/two'],
    });
    expect(partial.some((error) => error.includes('/two has no edge verdict'))).toBe(true);

    const foreign = validate({
      matrix: {
        surfaces: [surface({ routes: ['/one'], edge: { '/one': 'public', '/three': 'never' } })],
      },
      repoRoot: root,
      routes: ['/one'],
    });
    expect(foreign.some((error) => error.includes('/three'))).toBe(true);

    const bad = validate({
      matrix: { surfaces: [surface({ edge: 'cached' })] },
      repoRoot: root,
      routes: ['/one'],
    });
    expect(bad.some((error) => error.includes('must be one of'))).toBe(true);
  });

  it('refuses a never verdict on a force-static document (#2666)', () => {
    const root = makeRepo({
      'app/root/page.tsx': "export const dynamic = 'force-static';",
    });
    const matrix = {
      surfaces: [surface({ id: 'root', routes: ['/root'], edge: 'never' })],
    };
    const routes = ['/root'];

    const errors = validate({ matrix, repoRoot: root, routes });
    expect(errors.some((error) => error.includes('force-static'))).toBe(true);

    expect(
      validate({
        matrix: { surfaces: [surface({ id: 'root', routes: ['/root'], edge: 'public' })] },
        repoRoot: root,
        routes,
        probes: { public: ['/root'], private: [] },
      })
    ).toEqual([]);
  });

  it('requires a never verdict to be source-justified or carry a source-backed reason (#2666)', () => {
    const root = makeRepo({
      'app/plain/page.tsx': 'export default function Page() { return null; }',
      'app/form/page.tsx': 'export default function Page() { return <form />; }',
      'app/redir/page.tsx': "import { redirect } from 'next/navigation'; redirect('/');",
      'app/read/page.tsx': 'export default async function Page() { const q = await searchParams; }',
    });
    const matrix = {
      surfaces: [
        surface({ id: 'plain', routes: ['/plain'], edge: 'never', shell: 'none' }),
        surface({ id: 'form', routes: ['/form'], edge: 'never', shell: 'none' }),
        surface({ id: 'redir', routes: ['/redir'], edge: 'never', shell: 'none' }),
        surface({ id: 'read', routes: ['/read'], edge: 'never', shell: 'none' }),
      ],
    };
    const routes = ['/plain', '/form', '/redir', '/read'];

    const missing = validate({ matrix, repoRoot: root, routes });
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('/plain');
    expect(missing[0]).toContain('edge: never');

    const badEvidence = validate({
      matrix: {
        surfaces: [
          surface({
            id: 'plain',
            routes: ['/plain'],
            edge: 'never',
            shell: 'none',
            edgeNever: { '/plain': { reason: 'a special screen', evidence: 'AbsentComponent' } },
          }),
          ...matrix.surfaces.slice(1),
        ],
      },
      repoRoot: root,
      routes,
    });
    expect(badEvidence.some((error) => error.includes('does not appear'))).toBe(true);

    const justified = validate({
      matrix: {
        surfaces: [
          surface({
            id: 'plain',
            routes: ['/plain'],
            edge: 'never',
            shell: 'none',
            edgeNever: { '/plain': { reason: 'a special screen', evidence: 'function Page' } },
          }),
          ...matrix.surfaces.slice(1),
        ],
      },
      repoRoot: root,
      routes,
    });
    expect(justified).toEqual([]);

    const misplaced = validate({
      matrix: {
        surfaces: [
          surface({
            id: 'one',
            routes: ['/plain'],
            edge: 'public',
            shell: 'none',
            edgeNever: { '/plain': { reason: 'x', evidence: 'Page' } },
          }),
          surface({ id: 'form', routes: ['/form'], edge: 'private', shell: 'none' }),
          surface({ id: 'redir', routes: ['/redir'], edge: 'private', shell: 'none' }),
          surface({ id: 'read', routes: ['/read'], edge: 'private', shell: 'none' }),
        ],
      },
      repoRoot: root,
      routes,
    });
    expect(misplaced.some((error) => error.includes('not marked edge: never'))).toBe(true);
  });

  it('refuses a public verdict on a route that renders per viewer', () => {
    const root = makeRepo({
      'app/one/page.tsx': 'export default function Page() { return null; }',
      'app/two/page.tsx': "export const dynamic = 'force-dynamic';",
    });

    expect(
      validate({
        matrix: { surfaces: [surface({ routes: ['/one'] })] },
        repoRoot: root,
        routes: ['/one'],
      })
    ).toEqual([]);

    const errors = validate({
      matrix: { surfaces: [surface({ routes: ['/two'] })] },
      repoRoot: root,
      routes: ['/two'],
    });
    expect(errors.some((error) => error.includes('edge: public'))).toBe(true);
  });

  it('ties the probe lists to the verdicts, in both directions (#2451)', () => {
    const root = makeRepo({
      'app/one/page.tsx': '',
      'app/two/page.tsx': '',
    });
    const matrix = {
      surfaces: [
        surface({ id: 'one', routes: ['/one'], edge: 'public' }),
        surface({ id: 'two', routes: ['/two'], edge: 'private' }),
      ],
    };
    const routes = ['/one', '/two'];

    expect(
      validate({ matrix, repoRoot: root, routes, probes: { public: ['/one'], private: ['/two'] } })
    ).toEqual([]);

    const unprobed = validate({
      matrix,
      repoRoot: root,
      routes,
      probes: { public: [], private: ['/two'] },
    });
    expect(unprobed.some((error) => error.includes('never probes it'))).toBe(true);

    const wrongSide = validate({
      matrix,
      repoRoot: root,
      routes,
      probes: { public: ['/one', '/two'], private: [] },
    });
    expect(wrongSide.some((error) => error.includes('its surface says edge: private'))).toBe(true);

    const unclaimed = validate({
      matrix,
      repoRoot: root,
      routes,
      probes: { public: ['/one', '/elsewhere'], private: ['/two'] },
    });
    expect(unclaimed.some((error) => error.includes('no surface row claims it'))).toBe(true);
  });

  it('resolves a probed path through an exact route, a pattern, then a prefix', () => {
    const surfaces = [
      surface({ id: 'home', routes: ['/'] }),
      surface({ id: 'post', routes: ['/post/[slug]'], edge: 'never' }),
      surface({ id: 'admin', routes: [], prefix: '/admin', edge: 'private' }),
    ];
    expect(edgeVerdictAt('/', surfaces)).toBe('public');
    expect(edgeVerdictAt('/post/first', surfaces)).toBe('never');
    expect(edgeVerdictAt('/admin/news', surfaces)).toBe('private');
    expect(edgeVerdictAt('/nowhere', surfaces)).toBeUndefined();
    expect(matchesRoutePattern('/post/first', '/post/[slug]')).toBe(true);
    expect(matchesRoutePattern('/post', '/post/[slug]')).toBe(false);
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
    expect(markdown).toContain('precached | public |');
    expect(markdown).toContain('_ungated_');
    expect(renderMarkdown(matrix)).toBe(markdown);
  });
});
