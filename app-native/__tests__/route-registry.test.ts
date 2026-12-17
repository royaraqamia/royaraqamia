import { describe, expect, it } from 'vitest';

import manifest from '../routes.json';
import { ROUTE_LOADERS, ROUTE_TITLES, routeLoader, routeTitle } from '../route-registry';

describe('the shell route registry (ADR-0287)', () => {
  it('has one loader and one title for every bundled pattern', () => {
    for (const route of manifest.bundled) {
      expect(routeLoader(route.pattern), route.pattern).not.toBeNull();
      expect(routeTitle(route.pattern), route.pattern).not.toBe('');
    }
    expect(Object.keys(ROUTE_LOADERS).sort()).toEqual(
      manifest.bundled.map((route) => route.pattern).sort()
    );
    expect(Object.keys(ROUTE_TITLES).sort()).toEqual(
      manifest.bundled.map((route) => route.pattern).sort()
    );
  });

  it('rejects a pattern the bundle does not own', () => {
    expect(routeLoader('/admin')).toBeNull();
  });
});
