#!/usr/bin/env node
/**
 * `npm run check:native-release` — the app target's release gate (#2503, #2530).
 *
 * Refuses a release whose bundle opens on the diagnostics instrument, or one
 * that lost the instrument the phone's gates read. The rule lives in
 * `scripts/lib/native-release.mjs`; the Android release paths and the release
 * workflow run this before Gradle, and `native:build` re-reads it in production.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseRefusals } from './lib/native-release.mjs';

// `npm run` resolves the repository root, and so does a test that imports this.
const ROOT = process.cwd();

function main() {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'app-native', 'routes.json'), 'utf8'));
  const refusals = releaseRefusals({ manifest });

  if (refusals.length > 0) {
    console.error('native release: this bundle must not ship');
    for (const refusal of refusals) console.error(`  ${refusal}`);
    process.exit(1);
  }

  const door = manifest.documents.find((document) => document.path === '/');
  const instrument = manifest.documents.find((document) => document.kind === 'instrument');
  console.log(
    `native release: the door is ${door.entry}; the instrument rides at ${instrument.path} behind the version-line gesture`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
