import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { checkManifest, checkTree } from '../lib/native-manifest.mjs';
import { compare, measure } from '../check-native-budget.mjs';

/** Vitest runs from the repository root, which is what the checkers resolve too. */
const ROOT = process.cwd();

const docPatterns = ['/', '/news', '/habitflow'];
const appRouteSet = new Set(['/', '/news']);
const redirects = new Set(['/habitflow']);

function manifest(overrides = {}) {
  return {
    version: 1,
    documents: [
      { path: '/', entry: 'diagnostics', kind: 'app', why: 'the instrument' },
      { path: '/news', entry: 'news', kind: 'app', why: 'the digest' },
    ],
    bundled: [
      { pattern: '/', draws: '/' },
      { pattern: '/news', draws: '/news' },
      { pattern: '/habitflow', draws: '/' },
    ],
    remote: [{ pattern: '/privacy', why: 'legal' }],
    ...overrides,
  };
}

describe('checkManifest', () => {
  it('accepts a manifest that agrees with the plan and the tree', () => {
    expect(
      checkManifest({
        manifest: manifest(),
        appRouteSet: new Set([...appRouteSet, '/privacy']),
        docPatterns,
        redirects,
      })
    ).toEqual([]);
  });

  it('refuses a bundled pattern the plan does not name', () => {
    const problems = checkManifest({
      manifest: manifest({
        bundled: [...manifest().bundled, { pattern: '/extra', draws: '/extra' }],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy', '/extra']),
      docPatterns,
      redirects,
    });
    expect(problems.join('\n')).toContain('extra: /extra');
  });

  it('refuses a pattern the app draws but Next does not serve', () => {
    const problems = checkManifest({
      manifest: manifest(),
      appRouteSet: new Set(['/privacy']),
      docPatterns,
      redirects: new Set(),
    });
    expect(problems.join('\n')).toContain('/news is neither a page nor a configured tab redirect');
  });

  it('refuses a page drawn as a tab and a tab drawn as itself', () => {
    const problems = checkManifest({
      manifest: manifest({
        bundled: [
          { pattern: '/', draws: '/' },
          { pattern: '/news', draws: '/' },
          { pattern: '/habitflow', draws: '/habitflow' },
        ],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy']),
      docPatterns,
      redirects,
    });
    expect(problems.join('\n')).toContain('/news is a page but the manifest draws it as a tab');
    expect(problems.join('\n')).toContain('/habitflow draws itself but Next serves it as a tab');
  });

  it('refuses a document for a route the bundle does not carry', () => {
    const problems = checkManifest({
      manifest: manifest({
        documents: [
          { path: '/', entry: 'diagnostics', kind: 'app', why: 'the instrument' },
          { path: '/news', entry: 'news', kind: 'app', why: 'the digest' },
          { path: '/admin', entry: 'admin', kind: 'app', why: 'no' },
        ],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy']),
      docPatterns,
      redirects,
    });
    expect(problems.join('\n')).toContain('/admin is built but is not a bundled route');
  });

  it('refuses a bundled pattern with no document to draw it', () => {
    const problems = checkManifest({
      manifest: manifest({
        documents: [
          { path: '/diagnostics', entry: 'diagnostics', kind: 'instrument', why: 'the instrument' },
        ],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy']),
      docPatterns,
      redirects,
    });
    expect(problems.join('\n')).toContain('/news is bundled but no document answers /news');
  });

  it('accepts an instrument at a path the plan does not list', () => {
    const problems = checkManifest({
      manifest: manifest({
        documents: [
          { path: '/', entry: 'door', kind: 'app', why: 'the door' },
          { path: '/news', entry: 'news', kind: 'app', why: 'the digest' },
          { path: '/diagnostics', entry: 'diagnostics', kind: 'instrument', why: 'the panel' },
        ],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy']),
      docPatterns,
      redirects,
    });
    expect(problems).toEqual([]);
  });

  it('refuses a duplicate pattern on both sides of the split', () => {
    const problems = checkManifest({
      manifest: manifest({
        remote: [
          { pattern: '/privacy', why: 'legal' },
          { pattern: '/news', why: 'duplicate' },
        ],
      }),
      appRouteSet: new Set([...appRouteSet, '/privacy']),
      docPatterns,
      redirects,
    });
    expect(problems.join('\n')).toContain('/news is both bundled and remote');
  });

  it('passes on this tree', () => {
    const { problems, missingEntries } = checkTree(ROOT);
    expect(problems).toEqual([]);
    expect(missingEntries).toEqual([]);
  });
});

describe('the asset budget', () => {
  it('measures one build output, raw and gzipped', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'native-budget-'));
    try {
      writeFileSync(path.join(dir, 'index.html'), '<!doctype html>'.repeat(20));
      writeFileSync(path.join(dir, 'asset.js'), 'console.log("x");'.repeat(20));
      const measured = measure(dir);
      expect(measured.files).toBe(2);
      expect(measured.rawBytes).toBeGreaterThan(0);
      expect(measured.gzipBytes).toBeLessThan(measured.rawBytes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails growth past either ceiling and says by how much', () => {
    const problems = compare(
      { files: 2, rawBytes: 120, gzipBytes: 60 },
      { rawBytes: 100, gzipBytes: 60 }
    );
    expect(problems).toEqual([expect.stringContaining('rawBytes grew past the ceiling')]);
  });

  it('passes at or under the ceiling', () => {
    expect(
      compare({ files: 1, rawBytes: 100, gzipBytes: 60 }, { rawBytes: 100, gzipBytes: 60 })
    ).toEqual([]);
  });
});
