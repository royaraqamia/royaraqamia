#!/usr/bin/env node
/**
 * Bundles the turn runner for the runtime image.
 *
 * Only local TypeScript is bundled; npm packages stay external so Node resolves
 * them from the image's node_modules. The alias `@/` comes from tsconfig.json,
 * which is what makes the runner import the same services the web uses rather
 * than a second copy of the turn's logic.
 */
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, 'scripts/dist/turn-worker.mjs');

// A worker has no request. Next 16 has no Node ESM export map for its subpaths
// and `server-only` is a bundler marker with no runtime package, so the two
// harmless cases are aliased to shims below and every other request-only import
// fails the build here rather than at 3 a.m. in the container.
const REQUEST_ONLY = ['next/headers', 'next/navigation', 'next/server', 'server-only'];

await build({
  entryPoints: [resolve(root, 'scripts/turn-worker.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  alias: {
    'server-only': resolve(root, 'scripts/turn-worker-server-only-shim.mjs'),
    'next/server': resolve(root, 'scripts/turn-worker-next-server-shim.mjs'),
  },
  packages: 'external',
  tsconfig: resolve(root, 'tsconfig.json'),
  logLevel: 'warning',
});

const bundle = await readFile(outfile, 'utf8');
for (const specifier of REQUEST_ONLY) {
  if (bundle.includes(`"${specifier}"`)) {
    throw new Error(`turn worker bundle imports request-only module ${specifier}`);
  }
}

console.log('turn worker bundled to scripts/dist/turn-worker.mjs');
