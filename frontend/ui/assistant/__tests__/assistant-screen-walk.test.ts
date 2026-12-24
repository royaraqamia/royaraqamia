import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { bundledRoutes, localUrlFor } from '@/app-native/route-table';
import { publishedScreen } from '@/frontend/state/screen-context';
import { recordScreenLocation } from '@/frontend/state/screen-location';
import { assistantDoorIsDrawn } from '@/frontend/ui/assistant/assistant-door';
import { resolveScreen } from '@/shared/contracts/screens';

interface MatrixSurface {
  id: string;
  routes?: string[];
  prefix?: string;
}

interface Matrix {
  surfaces: MatrixSurface[];
  weightSamples?: Record<string, string | string[]>;
}

const matrix = JSON.parse(
  readFileSync(resolve(process.cwd(), 'perf/surfaces.json'), 'utf8')
) as Matrix;

/** A concrete path for a route pattern, using the matrix's own weight samples. */
function concretePath(pattern: string): string {
  if (!pattern.includes('[')) return pattern;
  const sample = matrix.weightSamples?.[pattern];
  const concrete = Array.isArray(sample) ? sample[0] : sample;
  return concrete ?? pattern.replace(/\[[^\]]+\]/g, 'sample');
}

/** The pathname and query one matrix route addresses. */
function locationOf(route: string): { pathname: string; search: string } {
  const queryAt = route.indexOf('?');
  const path = queryAt === -1 ? route : route.slice(0, queryAt);
  const query = queryAt === -1 ? '' : route.slice(queryAt + 1);
  const url = new URL(`${concretePath(path)}${query ? `?${query}` : ''}`, 'http://walk.local');
  return { pathname: url.pathname, search: url.search.replace(/^\?/, '') };
}

/** The surface a bundled pattern belongs to, from the one matrix. */
function expectedBundledSurface(pattern: string): string | null {
  const direct = matrix.surfaces.find((surface) => surface.routes?.includes(pattern));
  if (direct) return direct.id;
  const tab = matrix.surfaces.find((surface) => surface.routes?.includes(`/?tab=${pattern}`));
  return tab?.id ?? null;
}

/**
 * Every screen on both clients, walked from one list (ADR-0181).
 *
 * The web routes come from `perf/surfaces.json`; the bundled shell routes come
 * from `app-native/routes.json` and are normalised through the shell's own
 * `localUrlFor`. Each route must resolve to its surface (an unmapped route fails
 * the walk), draw the assistant door unless it is the conversation or sign-in
 * flow, and publish that same screen id from the recorded location. A new route
 * with no mapping fails here instead of reaching a member as a blind screen.
 */
describe('the assistant screen walk', () => {
  afterEach(() => {
    recordScreenLocation(null);
  });

  it('walks every web screen, checks the door and publishes the expected screen id', () => {
    for (const surface of matrix.surfaces) {
      const routes = [...(surface.routes ?? []), ...(surface.prefix ? [surface.prefix] : [])];
      expect(routes.length, `${surface.id} has a route`).toBeGreaterThan(0);
      const shouldDraw = surface.id !== 'auth' && surface.id !== 'chats';

      for (const route of routes) {
        const { pathname, search } = locationOf(route);
        const resolved = resolveScreen(pathname, search);
        expect(resolved?.screenId, `${route} is mapped to a surface`).toBe(surface.id);
        expect(assistantDoorIsDrawn(pathname), `${route} draws the assistant door`).toBe(
          shouldDraw
        );

        recordScreenLocation({ pathname, search, title: 'Walk' });
        const snapshot = publishedScreen();
        if (surface.id === 'admin') {
          expect(snapshot, `${route} is blind`).toEqual({ blind: true });
        } else {
          expect(snapshot, `${route} publishes its screen id`).toMatchObject({
            route: pathname,
            screenId: surface.id,
          });
        }
      }
    }
  });

  it('walks every bundled shell screen, checks the door and publishes the expected screen id', () => {
    for (const route of bundledRoutes()) {
      const expected = expectedBundledSurface(route.pattern);
      expect(expected, `bundled ${route.pattern} names a matrix surface`).not.toBeNull();

      const { pathname, search } = locationOf(route.pattern);
      const local = localUrlFor(pathname, search ? `?${search}` : '');
      expect(local, `bundled ${route.pattern} has a shell address`).not.toBeNull();

      const address = new URL(local!, 'http://walk.local');
      const localSearch = address.search.replace(/^\?/, '');
      const resolved = resolveScreen(address.pathname, localSearch);
      expect(resolved?.screenId, `bundled ${route.pattern} is mapped to a surface`).toBe(expected);
      expect(
        assistantDoorIsDrawn(address.pathname),
        `bundled ${route.pattern} draws the assistant door`
      ).toBe(expected !== 'auth' && expected !== 'chats');

      recordScreenLocation({ pathname: address.pathname, search: localSearch, title: 'Walk' });
      expect(publishedScreen(), `bundled ${route.pattern} publishes its screen id`).toMatchObject({
        route: address.pathname,
        screenId: expected,
      });
    }
  });
});
