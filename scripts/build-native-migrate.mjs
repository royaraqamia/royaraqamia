#!/usr/bin/env node
/**
 * Builds `capacitor-web/bundle-migrate.js` (#2514): the bundled origin's
 * one-time restore of the old origin's Local Store, outbox and guest rows.
 *
 * Built with esbuild rather than Vite because it is not a React document: it
 * loads the ten products' schema chains once, restores raw records and exits.
 * Keeping it in its own script is what stops those chains from riding every
 * screen's chunk.
 */

import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { nextPublicDefines } from './next-public-env.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = path.join(ROOT, 'capacitor-web', 'bundle-migrate.js');
const REACT = /node_modules[\\/]react[\\/]/;

export async function buildNativeMigrate(root = ROOT, output = OUTPUT) {
  const result = await build({
    entryPoints: [path.join(root, 'frontend', 'api', 'native-migrate.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome111',
    minify: true,
    outfile: output,
    tsconfig: path.join(root, 'tsconfig.json'),
    define: nextPublicDefines(),
    metafile: true,
    logLevel: 'warning',
  });

  const inputs = Object.keys(result.metafile.inputs);
  const fromReact = inputs.filter((file) => REACT.test(file));
  if (fromReact.length > 0) {
    throw new Error(
      `native-migrate must not depend on React, but it does: ${fromReact.join(', ')}`
    );
  }

  const leftover = readFileSync(output, 'utf8').match(/process\.env\.[A-Za-z_]+/);
  if (leftover) {
    throw new Error(
      `bundle-migrate.js still reads ${leftover[0]} — add it to nextPublicDefines() or remove the import`
    );
  }
  return { output, inputs: inputs.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildNativeMigrate()
    .then(({ output, inputs }) => {
      console.log(`  ✓ ${path.relative(ROOT, output)} built from ${inputs} modules`);
    })
    .catch((error) => {
      console.error(`  ✗ bundle-migrate.js: ${error.message}`);
      process.exit(1);
    });
}
