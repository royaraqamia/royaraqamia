/**
 * The app target's manifest rules (#2503).
 *
 * `app-native/routes.json` is the one list the build, the graph gate and the
 * phone read, and it has to keep saying what `docs/mobile/bundled-app.md` says:
 * the same 48 boundled patterns, each one a real route, and the remote classes
 * enrolled in the site. A pattern the app carries but Next does not serve is a
 * dead document; a page the app leaves out is a member opening a blank screen.
 *
 * Everything here is pure so the gate's tests can describe a tree.
 */

import path from 'node:path';
import { readdirSync, readFileSync, existsSync } from 'node:fs';

/** A route group directory, `(app)`, is not part of the URL. */
function isRouteGroup(name) {
  return name.startsWith('(') && name.endsWith(')');
}

/** Every URL pattern this Next app serves, from its `page.tsx` files. */
export function appRoutes(root) {
  const routes = new Set();

  function walk(dir, segments) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, isRouteGroup(entry.name) ? segments : [...segments, entry.name]);
      } else if (entry.name === 'page.tsx' || entry.name === 'page.ts') {
        routes.add(segments.length === 0 ? '/' : `/${segments.join('/')}`);
      }
    }
  }

  const appDir = path.join(root, 'app');
  if (existsSync(appDir)) walk(appDir, []);
  return routes;
}

/** The patterns the plan's bundled table names, in document order. */
export function docBundledPatterns(docSource) {
  const patterns = [];
  let inside = false;
  for (const line of docSource.split('\n')) {
    if (line.startsWith('### Bundled:')) {
      inside = true;
      continue;
    }
    if (inside && line.startsWith('### ')) break;
    if (!inside || !line.startsWith('|')) continue;
    for (const cell of line.split('|').slice(1, -1)) {
      if (!cell.includes('/') || /Routes|Why/.test(cell)) continue;
      for (const match of cell.matchAll(/`(\/[^`]*)`/g)) patterns.push(match[1]);
    }
  }
  return patterns;
}

/** The `source` strings `next.config.js` redirects, which is how a tab is served. */
export function redirectSources(nextConfigSource) {
  return new Set([...nextConfigSource.matchAll(/source:\s*'([^']+)'/g)].map((match) => match[1]));
}

/**
 * Every disagreement between the manifest, the plan and the tree. An empty list
 * is a manifest the app target can build from.
 */
export function checkManifest({ manifest, appRouteSet, docPatterns, redirects }) {
  const problems = [];
  const bundled = manifest.bundled ?? [];
  const remote = manifest.remote ?? [];
  const documents = manifest.documents ?? [];

  if (manifest.version !== 1) problems.push(`version is ${manifest.version}, expected 1`);

  const bundledPatterns = bundled.map((route) => route.pattern);
  const remotePatterns = remote.map((route) => route.pattern);

  if (new Set(bundledPatterns).size !== bundledPatterns.length) {
    problems.push('a bundled pattern is listed twice');
  }
  if (new Set(remotePatterns).size !== remotePatterns.length) {
    problems.push('a remote pattern is listed twice');
  }
  for (const pattern of bundledPatterns) {
    if (remotePatterns.includes(pattern)) problems.push(`${pattern} is both bundled and remote`);
  }

  const inPlan = [...docPatterns].sort().join('\n');
  const inManifest = [...bundledPatterns].sort().join('\n');
  if (inPlan !== inManifest) {
    const missing = docPatterns.filter((pattern) => !bundledPatterns.includes(pattern));
    const extra = bundledPatterns.filter((pattern) => !docPatterns.includes(pattern));
    problems.push(
      `bundled patterns disagree with the plan (missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'})`
    );
  }

  for (const route of bundled) {
    const isTab = !isRoute(route.pattern, appRouteSet);
    if (isTab && !redirects.has(route.pattern)) {
      problems.push(`${route.pattern} is neither a page nor a configured tab redirect`);
    }
    if (route.draws === route.pattern) {
      if (isTab) problems.push(`${route.pattern} draws itself but Next serves it as a tab`);
    } else if (route.draws === '/') {
      if (!isTab) problems.push(`${route.pattern} is a page but the manifest draws it as a tab`);
    } else {
      problems.push(`${route.pattern} draws ${route.draws}, which is neither itself nor the door`);
    }
  }

  for (const route of remote) {
    if (!route.why) problems.push(`${route.pattern} is remote without a reason`);
    if (!isRoute(route.pattern, appRouteSet)) {
      problems.push(`${route.pattern} is remote but Next serves no such route`);
    }
  }

  if (documents.length === 0) problems.push('no document is built');
  const documentPaths = new Set();
  const entries = new Set();
  for (const document of documents) {
    if (!document.path.startsWith('/'))
      problems.push(`document path ${document.path} is not a path`);
    if (documentPaths.has(document.path)) problems.push(`two documents answer ${document.path}`);
    if (entries.has(document.entry)) problems.push(`entry ${document.entry} is built twice`);
    documentPaths.add(document.path);
    entries.add(document.entry);
    if (document.path !== '/' && !bundledPatterns.includes(document.path)) {
      // The instrument answers a path the shell alone owns (`/diagnostics`): it
      // is not a member route, the site serves no such page, and the document is
      // reached only by the version-line gesture (#2504). Every other document
      // is a page the bundle claims, so it must be in the plan's bundled table.
      if (document.kind !== 'instrument') {
        problems.push(`${document.path} is built but is not a bundled route`);
      }
    }
    if (!document.why) problems.push(`document ${document.path} gives no reason`);
    if (document.kind !== 'app' && document.kind !== 'instrument') {
      problems.push(
        `document ${document.path} names kind ${String(document.kind)}, expected app or instrument`
      );
    }
  }

  // One shell document answers every member route (ADR-0287, ADR-0287): the
  // bundled pattern's `draws` still names whether it is a page or the door's
  // tab address, but the file that paints it is the shell at `/`.
  const hasShell = manifest.documents.some(
    (document) => document.path === '/' && document.kind === 'app'
  );
  for (const route of bundled) {
    if (!documentPaths.has(route.draws) && !hasShell) {
      problems.push(`${route.pattern} is bundled but no document answers ${route.draws}`);
    }
  }

  return problems;
}

function isRoute(pattern, appRouteSet) {
  return pattern === '/' || appRouteSet.has(pattern);
}

/** Reads the real tree and hands `checkManifest` its facts. */
export function checkTree(root) {
  const manifest = JSON.parse(readFileSync(path.join(root, 'app-native', 'routes.json'), 'utf8'));
  const doc = readFileSync(path.join(root, 'docs', 'mobile', 'bundled-app.md'), 'utf8');
  const nextConfig = readFileSync(path.join(root, 'next.config.js'), 'utf8');

  return {
    manifest,
    problems: checkManifest({
      manifest,
      appRouteSet: appRoutes(root),
      docPatterns: docBundledPatterns(doc),
      redirects: redirectSources(nextConfig),
    }),
    missingEntries: manifest.documents
      .filter(
        (document) =>
          !existsSync(path.join(root, 'app-native', 'entries', document.entry, 'index.html'))
      )
      .map((document) => document.entry),
  };
}
