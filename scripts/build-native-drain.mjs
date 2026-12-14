#!/usr/bin/env node
/**
 * Builds `capacitor-web/bundle-drain.js` (#2509): the bundled origin's Outbox
 * drain over the service worker's own product registry.
 *
 * The document loads it as a plain script at runtime, so nine products'
 * transports never enter a screen's chunk. It is bundled by esbuild rather than
 * Vite because it is not a React document: no provider stack, no DOM, only the
 * drain and the bridge.
 */

import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { nextPublicDefines } from './next-public-env.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENTRY = path.join(ROOT, 'frontend', 'api', 'native-drain.ts');
const OUTPUT = path.join(ROOT, 'capacitor-web', 'bundle-drain.js');
const REACT = /node_modules[\\/]react[\\/]/;

export async function buildNativeDrain(root = ROOT, output = OUTPUT) {
  const result = await build({
    entryPoints: [path.join(root, 'frontend', 'api', 'native-drain.ts')],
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
    throw new Error(`native-drain must not depend on React, but it does: ${fromReact.join(', ')}`);
  }

  const leftover = readFileSync(output, 'utf8').match(/process\.env\.[A-Za-z_]+/);
  if (leftover) {
    throw new Error(
      `bundle-drain.js still reads ${leftover[0]} — add it to nextPublicDefines() or remove the import`
    );
  }
  return { output, inputs: inputs.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildNativeDrain()
    .then(({ output, inputs }) => {
      console.log(`  ✓ ${path.relative(ROOT, output)} built from ${inputs} modules`);
    })
    .catch((error) => {
      console.error(`  ✗ bundle-drain.js: ${error.message}`);
      process.exit(1);
    });
}
