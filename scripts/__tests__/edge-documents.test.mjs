import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  DOCUMENTS_EXPRESSION_END,
  DOCUMENTS_EXPRESSION_START,
  DOCUMENTS_TABLE_END,
  DOCUMENTS_TABLE_START,
  ROOT,
  applyEdgeDocumentDocs,
  edgeDocumentExpression,
  edgeDocumentTable,
  loadSurfaceMatrix,
  validateEdgeDocuments,
} from '../edge-documents.mjs';

const surface = (id, routes, edge = 'public') => ({
  id,
  routes,
  edge,
  owner: 'static',
  read: 'swr',
  write: 'none',
  shell: 'none',
});

const matrixWith = (surfaces, edgeDocuments = {}) => ({
  surfaces,
  edgeDocuments: {
    prefixExceptions: { '/community/': ['/community/following'], '/quran/': ['/quran/api/'] },
    routes: {
      '/calculator': { what: 'the calculator root', ttl: '1 y' },
      '/community/[slug]': { what: 'published posts', ttl: '5 min' },
      '/quran/[surah]': { what: 'static surah pages', ttl: '1 y' },
    },
    ...edgeDocuments,
  },
});

const blankDocs = [
  DOCUMENTS_EXPRESSION_START,
  DOCUMENTS_EXPRESSION_END,
  '',
  DOCUMENTS_TABLE_START,
  DOCUMENTS_TABLE_END,
  '',
].join('\n');

const docsFor = (matrix) => applyEdgeDocumentDocs(blankDocs, matrix);

describe('Rule 1 generated from perf/surfaces.json', () => {
  it('projects public routes, exact roots, dynamic prefixes and prefix exceptions', () => {
    const matrix = matrixWith([
      surface('home', ['/']),
      surface('product', ['/?tab=/product', '/product']),
      surface('calculator', ['/calculator']),
      surface('community', ['/community', '/community/following'], {
        '/community': 'public',
        '/community/following': 'private',
      }),
      surface('post', ['/community/[slug]']),
      surface('quran', ['/quran', '/quran/[surah]']),
      surface('private', ['/account'], 'private'),
    ]);

    const expression = edgeDocumentExpression(matrix);
    expect(expression).toContain('http.request.uri.path eq "/"');
    expect(expression).toContain('http.request.uri.path in {');
    expect(expression).toContain('"/calculator"');
    expect(expression).toContain('"/product"');
    expect(expression).toContain('starts_with(http.request.uri.path, "/community/")');
    expect(expression).toContain('not starts_with(http.request.uri.path, "/community/following")');
    expect(expression).toContain('starts_with(http.request.uri.path, "/quran/")');
    expect(expression).toContain('not starts_with(http.request.uri.path, "/quran/api/")');
    expect(expression).not.toContain('"/account"');

    const table = edgeDocumentTable(matrix);
    expect(table).toContain('`/calculator`');
    expect(table).toContain('`/community/<slug>`');
    expect(table).toContain('`/quran/<surah>`');
    expect(table).not.toContain('/community/following');
  });

  it('changes the expression and table when a public row is added or removed (#2729)', () => {
    const base = matrixWith([
      surface('home', ['/']),
      surface('calculator', ['/calculator']),
      surface('community', ['/community', '/community/following'], {
        '/community': 'public',
        '/community/following': 'private',
      }),
      surface('post', ['/community/[slug]']),
      surface('quran', ['/quran', '/quran/[surah]']),
    ]);

    const added = matrixWith([...base.surfaces, surface('migrate', ['/migrate'])]);
    expect(edgeDocumentExpression(added)).toContain('"/migrate"');
    expect(edgeDocumentTable(added)).toContain('`/migrate`');
    expect(edgeDocumentExpression(added)).not.toBe(edgeDocumentExpression(base));

    const removed = matrixWith(base.surfaces.filter((row) => row.id !== 'calculator'));
    expect(edgeDocumentExpression(removed)).not.toContain('"/calculator"');
    expect(edgeDocumentTable(removed)).not.toContain('`/calculator`');
    expect(edgeDocumentTable(removed)).not.toBe(edgeDocumentTable(base));
  });

  it('fails a stale document and --write rewrites both blocks', () => {
    const matrix = matrixWith([surface('calculator', ['/calculator'])], { prefixExceptions: {} });
    const stale = validateEdgeDocuments({ matrix, docs: blankDocs });
    expect(stale.some((error) => error.includes('docs/edge-cache.md'))).toBe(true);
    expect(stale.some((error) => error.includes('Rule 1'))).toBe(true);

    const fixed = docsFor(matrix);
    expect(validateEdgeDocuments({ matrix, docs: fixed })).toEqual([]);
  });

  it('refuses a prefix exception that is not a public dynamic prefix or excludes a public route', () => {
    const matrix = matrixWith(
      [surface('quran', ['/quran', '/quran/[surah]']), surface('calculator', ['/calculator'])],
      { prefixExceptions: { '/quran/': ['/quran/api/'], '/missing/': ['/missing/x'] } }
    );
    const errors = validateEdgeDocuments({ matrix, docs: docsFor(matrix) });
    expect(errors.some((error) => error.includes('/missing/'))).toBe(true);

    const excludesPublic = matrixWith(
      [surface('quran', ['/quran', '/quran/[surah]', '/quran/public'])],
      { prefixExceptions: { '/quran/': ['/quran/public'] } }
    );
    const publicErrors = validateEdgeDocuments({
      matrix: excludesPublic,
      docs: docsFor(excludesPublic),
    });
    expect(publicErrors.some((error) => error.includes('excludes /quran/public'))).toBe(true);
  });

  it('matches the real matrix and generated document, including /calculator and /migrate', () => {
    const matrix = loadSurfaceMatrix(ROOT);
    const docs = readFileSync(join(ROOT, 'docs', 'edge-cache.md'), 'utf8');
    expect(validateEdgeDocuments({ matrix, docs })).toEqual([]);

    const expression = edgeDocumentExpression(matrix);
    expect(expression).toContain('"/calculator"');
    expect(expression).toContain('"/migrate"');
    const table = edgeDocumentTable(matrix);
    expect(table).toContain('`/calculator`');
    expect(table).toContain('`/migrate`');
  });
});
