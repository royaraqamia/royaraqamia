import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/**
 * Next forwards a request's query string onto a redirect destination. So a
 * redirect whose `has` condition matches a query value can loop on itself when
 * its destination is the same path (`/notifications` -> `/notifications` while
 * `tab=alerts` is still attached), or land on a clean path carrying the retired
 * query. This gate resolves every rule in `next.config.js` the way Next does —
 * source match, `has`/`missing`, query pass-through — and fails when a rule's
 * destination would match that same rule again.
 */
const require = createRequire(import.meta.url);
const nextConfig = require('../../next.config.js');
const { buildCustomRoute } = require('next/dist/lib/build-custom-route');
const { match } = require('next/dist/compiled/path-to-regexp');
const {
  matchHas,
  prepareDestination,
} = require('next/dist/shared/lib/router/utils/prepare-destination');
const { searchParamsToUrlQuery } = require('next/dist/shared/lib/router/utils/querystring');
const {
  parsedUrlQueryToParams,
} = require('next/dist/server/route-modules/app-route/helpers/parsed-url-query-to-params');

const ORIGIN = 'https://royaraqamia.com';

/** A concrete request that satisfies a rule's source and `has` conditions. */
function sampleUrl(rule) {
  const pathname = rule.source.replace(/:[A-Za-z0-9_]+(?:\*|\+|\?)?/g, 'sample');
  const search = new URLSearchParams();
  for (const condition of rule.has ?? []) {
    if (condition.type === 'query') {
      search.set(condition.key, condition.value ?? 'sample');
    }
  }
  return new URL(`${pathname}${search.size ? `?${search}` : ''}`, ORIGIN);
}

/** The first redirect Next's table answers for `url`, or null. */
function resolve(url, routes) {
  const query = searchParamsToUrlQuery(url.searchParams);
  const request = { headers: {}, cookies: {} };
  const pathname = url.pathname;

  for (const route of routes) {
    if (!pathname.match(route.regex)) continue;
    const pathMatch = match(route.source)(pathname);
    if (!pathMatch) continue;
    if (route.has || route.missing) {
      if (!matchHas(request, query, route.has, route.missing)) continue;
    }
    const { newUrl, parsedDestination } = prepareDestination({
      appendParamsToQuery: false,
      destination: route.destination,
      params: pathMatch.params,
      query,
    });
    const search = new URLSearchParams(parsedUrlQueryToParams(parsedDestination.query));
    return new URL(
      search.size > 0 ? `${newUrl}?${search.toString()}` : newUrl,
      parsedDestination.hostname
        ? `${parsedDestination.protocol}//${parsedDestination.hostname}`
        : url.origin
    );
  }
  return null;
}

describe('redirect table resolution with Next query pass-through', () => {
  it('never leaves a destination that matches the same rule again', async () => {
    const rules = await nextConfig.redirects();
    const routes = rules.map((rule) => buildCustomRoute('redirect', rule, ['/_next/']));

    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      const request = sampleUrl(rule);
      const destination = resolve(request, routes);

      expect(destination, `${rule.source} -> ${rule.destination} never matched`).not.toBeNull();
      if (!destination) continue;

      const again = resolve(destination, [routes[i]]);
      expect(
        again,
        `${rule.source} -> ${rule.destination} re-matches itself once the query is forwarded`
      ).toBeNull();

      const seen = new Set([request.href]);
      let current = destination;
      while (current && !seen.has(current.href)) {
        seen.add(current.href);
        current = resolve(current, routes);
      }
      expect(current?.href, `${rule.source} -> ${rule.destination} loops`).toBeUndefined();
    }
  });
});
