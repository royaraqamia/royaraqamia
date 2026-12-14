#!/usr/bin/env node
/**
 * `npm run check:native-manifest` — the app target's route manifest (#2503).
 *
 * The manifest names which routes the bundle draws and which it leaves to the
 * site, and it is checked against the plan (`docs/mobile/bundled-app.md`), the
 * routes Next actually serves, and the entry documents this tree builds. A
 * manifest that drifts from any of the three is the silent rot this gate exists
 * to stop.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTree } from './lib/native-manifest.mjs';

// `npm run` resolves the repository root, and so does a test that imports the
// checker.
const ROOT = process.cwd();

function main() {
  const { manifest, problems, missingEntries } = checkTree(ROOT);
  const failures = [
    ...problems,
    ...missingEntries.map((entry) => `app-native/entries/${entry}/index.html is missing`),
  ];

  if (failures.length > 0) {
    console.error('native manifest: the app target disagrees with the tree');
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
  }

  console.log(
    `native manifest: ${manifest.bundled.length} bundled patterns, ${manifest.remote.length} remote, ${manifest.documents.length} document(s)`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
