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
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [resolve(root, 'scripts/turn-worker.ts')],
  outfile: resolve(root, 'scripts/dist/turn-worker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  tsconfig: resolve(root, 'tsconfig.json'),
  logLevel: 'warning',
});

console.log('turn worker bundled to scripts/dist/turn-worker.mjs');
