import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

import robots from '@/app/robots';
import { GET } from '@/app/llms.txt/route';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { PUBLIC_SEO_SURFACES, SEO_PRIVATE_PREFIXES } from '@/shared/contracts/seo-surfaces';

const require = createRequire(import.meta.url);
const { redirects } = require('../../next.config.js') as {
  redirects: () => Promise<Array<{ source: string }>>;
};

/** robots.txt longest-match wins; `*` is a wildcard, a bare path is a prefix. */
function pathMatches(pattern: string, path: string): boolean {
  if (pattern === '/') return true;
  if (!pattern.includes('*')) return path === pattern || path.startsWith(`${pattern}/`);
  const source = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${source}$`).test(path);
}

function longestMatch(patterns: readonly string[], path: string): string | undefined {
  return patterns
    .filter((pattern) => pathMatches(pattern, path))
    .sort((a, b) => b.length - a.length)[0];
}

describe('public SEO contract', () => {
  it('registers each surface once with a title, description and render class', () => {
    const paths = PUBLIC_SEO_SURFACES.map((surface) => surface.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const surface of PUBLIC_SEO_SURFACES) {
      expect(surface.path.startsWith('/')).toBe(true);
      expect(surface.path).not.toContain('?');
      expect(surface.title.length).toBeGreaterThan(0);
      expect(surface.description.length).toBeGreaterThan(0);
      expect(['document', 'shell']).toContain(surface.render);
    }
    for (const prefix of SEO_PRIVATE_PREFIXES) {
      expect(paths).not.toContain(prefix);
    }
  });

  it('never submits a path the redirect table answers with a redirect', async () => {
    const sources = new Set((await redirects()).map((rule) => rule.source));
    const redirectsInRegistry = PUBLIC_SEO_SURFACES.map((surface) => surface.path).filter((path) =>
      sources.has(path)
    );
    expect(redirectsInRegistry).toEqual([]);
  });

  it('allows every registered surface in robots.txt, longest match wins', () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0]! : rules;
    const allow = Array.isArray(rule.allow) ? rule.allow : [rule.allow].filter(Boolean);
    const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow].filter(Boolean);

    for (const surface of PUBLIC_SEO_SURFACES) {
      const blocked = longestMatch(disallow as string[], surface.path);
      const permitted = longestMatch(allow as string[], surface.path);
      expect(permitted, `${surface.path} is not allowed`).toBeDefined();
      if (blocked) {
        expect(
          permitted!.length >= blocked.length,
          `${surface.path}: allow ${permitted} must beat disallow ${blocked}`
        ).toBe(true);
      }
    }
  });

  it('publishes only canonical document paths in llms.txt', async () => {
    const response = await GET(new NextRequest('https://royaraqamia.com/llms.txt'));
    expect(response.status).toBe(200);
    const body = await response.text();

    for (const surface of PUBLIC_SEO_SURFACES) {
      expect(body).toContain(`${surface.path})`);
    }
    // The prose explains what a tab is; no tab URL may be offered as a link.
    expect(body).not.toContain(`](${getCanonicalOrigin()}/?tab=`);
    expect(body).toContain('sitemap.xml');
  });
});
