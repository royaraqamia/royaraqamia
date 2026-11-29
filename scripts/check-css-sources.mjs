import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { maskComments, resolveSpecifier, sourceTargets } from './check-layers.mjs';

/**
 * Every route owns the utilities its components name (issue #1988, #497).
 *
 * The site compiles one stylesheet for the shell and one per surface. Tailwind
 * sees only what an `@source` names, so a component a stylesheet does not list
 * emits no rules. When the component is drawn by a route whose own stylesheet
 * omits it — and another, lazily loaded stylesheet happens to list it — the
 * page renders with dead classes until that chunk opens. That is how `/assistant`
 * lost the camera badge's anchor: `assistant-panel.tsx` compiled `-bottom-0.5`
 * into the panel's chunk, while the page that renders the badge had no
 * stylesheet at all.
 *
 * This check closes that gap without compiling CSS:
 *
 *   - a top-level `app/<route>/` that draws a `frontend/ui/<route>/` component
 *     with Tailwind classes must link a stylesheet from its layout or page;
 *   - every such component it reaches by a static import must sit under an
 *     `@source` of one of those linked stylesheets;
 *   - a linked stylesheet that has been deleted is a failure, not a silence.
 *
 * Imports made with `import()` are deliberately not followed: a lazily loaded
 * component's classes belong to its own chunk, not to the document's first
 * paint. The shell's sources (`app/global.css`) count, because the root layout
 * links them on every route.
 *
 * Run: `npm run check:css-sources`. Needs no server and no build.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const UI = join(ROOT, 'frontend', 'ui');
/** Folders under `app/` that are not user-facing styled surfaces. */
const NON_SURFACES = new Set(['api', '.well-known', '__tests__']);

const CSS_SPECIFIER = /\b(?:from\s+|import\s+)['"]([^'"]+\.css)['"]/g;
/** `import X from '…'`, `import type … from '…'`, `export … from '…'`, `import '…'`.
 *  A dynamic `import('…')` has no whitespace before the quote, so it is not one. */
const STATIC_SPECIFIER = /\b(?:from\s+|import\s+)['"]([^'"]+)['"]/g;
const CODE = /\.tsx?$/;

const repoPath = (file) => relative(ROOT, file).replace(/\\/g, '/');

/** CSS paths a module links, as written in its source. */
export function cssSpecifiers(source) {
  return [...source.matchAll(CSS_SPECIFIER)].map((match) => match[1]);
}

/** Specifiers followed by a static `import`/`export`, excluding stylesheet links. */
export function staticSpecifiers(source) {
  return [...source.matchAll(STATIC_SPECIFIER)]
    .map((match) => match[1])
    .filter((specifier) => !specifier.endsWith('.css'));
}

/** A component whose classes need a rule: a bare markup-only file needs none. */
export function declaresClasses(source) {
  return /className\s*=|\bcn\s*\(|\bcva\s*\(/.test(maskComments(source));
}

/** Top-level `app/` directories that own a page and therefore a surface. */
export function routeDirectories(appDir = APP) {
  return readdirSync(appDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !NON_SURFACES.has(entry.name) &&
        existsSync(join(appDir, entry.name, 'page.tsx'))
    )
    .map((entry) => entry.name)
    .sort();
}

/** The page and every layout that wraps it, root first. */
export function routeSources(route, appDir = APP) {
  return [
    join(appDir, 'layout.tsx'),
    join(appDir, route, 'layout.tsx'),
    join(appDir, route, 'page.tsx'),
  ].filter((file) => existsSync(file));
}

/** Stylesheets linked by the document (layouts/pages), and links to missing files. */
export function documentStylesheets(sources) {
  return documentStylesheetsIn(sources);
}

/** The stylesheet links in a set of files, plus links to files that are gone. */
export function documentStylesheetsIn(sources) {
  const stylesheets = new Set();
  const missing = [];

  for (const file of sources) {
    for (const specifier of cssSpecifiers(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('@') || specifier.includes('node_modules')) continue;
      const target = resolve(dirname(file), specifier);
      if (existsSync(target) && statSync(target).isFile()) stylesheets.add(target);
      else missing.push({ from: file, specifier });
    }
  }
  return { stylesheets: [...stylesheets], missing };
}

/** Files reached through static imports only — a dynamic chunk is not the document. */
export function staticGraph(seeds) {
  const seen = new Set();
  const queue = [...seeds];

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file) || !CODE.test(file) || !existsSync(file)) continue;
    seen.add(file);
    const source = maskComments(readFileSync(file, 'utf8'));
    for (const specifier of staticSpecifiers(source)) {
      const target = resolveSpecifier(file, specifier);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return seen;
}

/** Files the linked stylesheets compile. Shares the parser with `check:layers`. */
export function coveredFiles(stylesheets) {
  return new Set(
    stylesheets.flatMap((sheet) => sourceTargets(repoPath(sheet)).flatMap((target) => target.files))
  );
}

/** What one route draws and what its document stylesheets cover. */
export function inspectRoute(route, appDir = APP) {
  const sources = routeSources(route, appDir);
  const { stylesheets, missing } = documentStylesheets(sources);
  const covered = coveredFiles(stylesheets);
  const area = join(UI, route);

  const uncovered = [...staticGraph(sources)]
    .filter(
      (file) =>
        file.endsWith('.tsx') &&
        file.startsWith(area + sep) &&
        declaresClasses(readFileSync(file, 'utf8'))
    )
    .filter((file) => !covered.has(file))
    .map(repoPath)
    .sort();

  const shellSheets = documentStylesheets([join(appDir, 'layout.tsx')]).stylesheets;

  return { route, sources, stylesheets, shellSheets, missing, uncovered };
}

/** Human-readable failures from a set of inspected routes. */
export function findings(reports) {
  const errors = [];

  for (const report of reports) {
    const where = `app/${report.route}`;
    for (const link of report.missing) {
      errors.push(
        `${where}: ${repoPath(link.from)} links "${link.specifier}", but that stylesheet does not exist`
      );
    }

    const hasSurfaceSheet = report.stylesheets.some((sheet) => !report.shellSheets.includes(sheet));
    if (!hasSurfaceSheet) {
      errors.push(
        `${where}: no route stylesheet is linked from its layout or page — add ${where}/app.css and import it`
      );
    }

    for (const file of report.uncovered) {
      errors.push(`${where}: ${file} draws classes no stylesheet linked by this route compiles`);
    }
  }

  return errors;
}

export function main() {
  const reports = routeDirectories().map((route) => inspectRoute(route));
  const errors = findings(reports);

  if (errors.length > 0) {
    console.error(
      `✗ css-sources: ${errors.length} problem(s). A surface's components must be\n` +
        `  compiled by the stylesheet its own document links, not by a lazy chunk.\n`
    );
    for (const error of errors) console.error(`  ${error}`);
    process.exitCode = 1;
    return 1;
  }

  console.log(
    `✓ css-sources: ${reports.length} routes link a stylesheet that covers the components they draw`
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
